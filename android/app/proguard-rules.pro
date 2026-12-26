# Keep JS interface bridge methods through R8 minification in release APKs.
-keep class io.github.kire321.thairpg2.ThaiTtsBridge {
    *;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
