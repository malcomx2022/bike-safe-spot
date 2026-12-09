#!/usr/bin/env bash
# Lot AJ (E4) : env_file_value <fichier> <NOM> écrit la valeur de NOM lue dans un fichier .env, sans
# l'exécuter (un mot de passe avec `$`, `&` ou `;` ne se lance jamais). Comprend les formes que
# lit aussi dotenv : `export NOM=…`, espaces en tête, guillemets doubles ou simples, commentaire
# ` # …` après une valeur sans guillemets, fin de ligne Windows. La dernière définition l'emporte.
# Avant ce lot, `export NOM=…` ou `NOM='…'` donnait une valeur vide ou entourée de guillemets
# (STORAGE_DRIVER mal lu ⇒ vérification des dossiers à tort, PORT perdu ⇒ /api/ready sur 4000).
env_file_value() {
  local file="$1" name="$2" line value
  line="$(sed -n "s/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}$name[[:space:]]*=//p" "$file" | tail -n 1)"
  line="${line%$'\r'}"
  line="${line#"${line%%[![:space:]]*}"}" # espaces en tête
  case "$line" in
    \"*) value="${line#\"}"; value="${value%%\"*}" ;;
    \'*) value="${line#\'}"; value="${value%%\'*}" ;;
    *) value="${line%%[[:space:]]#*}"; value="${value%"${value##*[![:space:]]}"}" ;;
  esac
  printf '%s' "$value"
}
