#!/usr/bin/env bash
# Выпускает мод: сборка, релиз на GitHub, latest.json для напоминания в игре, выкладка сайта.
# Версию перед запуском поднять в mod/gradle.properties, изменения закоммитить и отправить.
set -euo pipefail
cd "$(dirname "$0")/.."
prop() { sed -n "s/^$1=//p" mod/gradle.properties; }
v=$(prop mod_version); mc=$(prop minecraft_version); jar="mod/build/libs/pepeguesser-$v+mc$mc.jar"
[ -z "$(git status --porcelain)" ] || { echo "Сначала закоммитьте изменения"; exit 1; }
(cd mod && ./gradlew ${JAVA_HOME:+-Dorg.gradle.java.home=$JAVA_HOME} --console=plain -q build)
mkdir -p dist
gh release create "v$v" "$jar" --target "$(git rev-parse HEAD)" --title "Мод $v" --notes "${1:-Для Minecraft $mc. Положите jar в папку mods вместо старого.}"
printf '{"version":"%s","minecraft":"%s","url":"https://github.com/Vadyanik/pepeguesser/releases/tag/v%s","jar":"https://github.com/Vadyanik/pepeguesser/releases/download/v%s/pepeguesser-%s%%2Bmc%s.jar"}\n' "$v" "$mc" "$v" "$v" "$v" "$mc" > dist/latest.json
deploy/deploy.sh
