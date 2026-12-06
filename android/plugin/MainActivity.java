package app.her.zach;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HerNativePlugin.class);
        registerPlugin(HerBrainPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
