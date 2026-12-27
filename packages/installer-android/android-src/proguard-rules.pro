# R8 shrinks and optimises the release (scripts/android.mjs). Capacitor's own rules keep the plugins
# (TcpSocketPlugin, UiPlugin, KeyLockPlugin), whose methods it finds by their names.

# The names stay: a person's crash log can be read without the mapping file of that release.
-dontobfuscate
-keepattributes SourceFile,LineNumberTable
