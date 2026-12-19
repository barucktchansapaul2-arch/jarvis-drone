#!/bin/sh
# Construit avec les certificats de Windows : l'antivirus de ce PC inspecte les connexions HTTPS.
exec "$HOME/.rtm-android/gradle-8.10.2/bin/gradle.bat" --console=plain -Djavax.net.ssl.trustStoreType=Windows-ROOT -Djavax.net.ssl.trustStore=NONE "$@"
