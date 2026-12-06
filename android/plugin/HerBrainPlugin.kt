package app.her.zach

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.MessageCallback
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

// Her's phone brain: Google's LiteRT-LM engine running a small Qwen model on the phone's processor.
@CapacitorPlugin(name = "HerBrain")
class HerBrainPlugin : Plugin() {
    private val exec = Executors.newSingleThreadExecutor()
    private var engine: Engine? = null
    private val modelUrl = "https://huggingface.co/litert-community/Qwen2.5-1.5B-Instruct/resolve/main/Qwen2.5-1.5B-Instruct_multi-prefill-seq_q8_ekv4096.litertlm"

    private fun modelFile() = File(context.filesDir, "her-phone-brain.litertlm")

    @PluginMethod
    fun status(call: PluginCall) {
        val f = modelFile()
        val r = JSObject()
        r.put("downloaded", f.exists() && f.length() > 100_000_000L)
        r.put("bytes", f.length())
        r.put("loaded", engine != null)
        call.resolve(r)
    }

    @PluginMethod
    fun download(call: PluginCall) {
        exec.execute {
            try {
                val part = File(context.filesDir, "her-phone-brain.part")
                var url = URL(modelUrl)
                var conn: HttpURLConnection
                var hops = 0
                while (true) {
                    conn = url.openConnection() as HttpURLConnection
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 30000
                    conn.readTimeout = 60000
                    val code = conn.responseCode
                    if (code in 300..399 && hops < 8) { url = URL(url, conn.getHeaderField("Location")); conn.disconnect(); hops++; continue }
                    if (code != 200) throw Exception("server said $code")
                    break
                }
                val total = conn.contentLengthLong
                var done = 0L
                var lastSent = 0L
                conn.inputStream.use { input ->
                    part.outputStream().use { out ->
                        val buf = ByteArray(1 shl 16)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            done += n
                            if (done - lastSent > 4_000_000L) {
                                lastSent = done
                                val p = JSObject(); p.put("done", done); p.put("total", total)
                                notifyListeners("progress", p)
                            }
                        }
                    }
                }
                if (!part.renameTo(modelFile())) throw Exception("couldn't save the file")
                call.resolve()
            } catch (t: Throwable) {
                call.reject("Download failed: " + (t.message ?: t.toString()))
            }
        }
    }

    @PluginMethod
    fun load(call: PluginCall) {
        exec.execute {
            try {
                if (engine == null) {
                    val e = Engine(EngineConfig(modelPath = modelFile().absolutePath, backend = Backend.CPU(), cacheDir = context.cacheDir.path))
                    e.initialize()
                    engine = e
                }
                call.resolve()
            } catch (t: Throwable) {
                call.reject("Couldn't start her phone brain: " + (t.message ?: t.toString()))
            }
        }
    }

    @PluginMethod
    fun generate(call: PluginCall) {
        val system = call.getString("system") ?: ""
        val prompt = call.getString("prompt") ?: ""
        exec.execute {
            try {
                val eng = engine ?: throw Exception("her phone brain isn't loaded")
                val conv = eng.createConversation(ConversationConfig(systemInstruction = Contents.of(system)))
                conv.sendMessageAsync(prompt, object : MessageCallback {
                    override fun onMessage(message: Message) {
                        val p = JSObject(); p.put("text", message.toString()); notifyListeners("token", p)
                    }
                    override fun onDone() {
                        val p = JSObject(); p.put("done", true); notifyListeners("token", p)
                        try { (conv as? AutoCloseable)?.close() } catch (_: Throwable) {}
                    }
                    override fun onError(throwable: Throwable) {
                        val p = JSObject(); p.put("error", throwable.message ?: throwable.toString()); notifyListeners("token", p)
                        try { (conv as? AutoCloseable)?.close() } catch (_: Throwable) {}
                    }
                })
                call.resolve()
            } catch (t: Throwable) {
                call.reject("She couldn't answer: " + (t.message ?: t.toString()))
            }
        }
    }
}
