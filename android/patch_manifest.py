# Adds the permissions Her needs (microphone, seeing which apps are installed) to the Android manifest.
# Signed with the permanent key stored in the repo secrets.
import re, sys
p = sys.argv[1]; s = open(p).read()
perms = ['android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS', 'android.permission.POST_NOTIFICATIONS']
for perm in perms:
    if perm not in s:
        s = s.replace('<application', f'<uses-permission android:name="{perm}" />\n    <application', 1)
if '<queries>' not in s:
    s = s.replace('<application', '<queries>\n        <intent>\n            <action android:name="android.intent.action.MAIN" />\n            <category android:name="android.intent.category.LAUNCHER" />\n        </intent>\n        <intent>\n            <action android:name="android.intent.action.VIEW" />\n            <data android:scheme="https" />\n        </intent>\n    </queries>\n    <application', 1)
open(p, 'w').write(s)
print('manifest patched')
