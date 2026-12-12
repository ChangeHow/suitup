#!/bin/bash
# Standalone, review-gated cleanup of Suitup installation paths on macOS.

set -uo pipefail

readonly prefix=/opt/homebrew
readonly shared_prefix=/usr/local
readonly paths_dir=/etc/paths.d
readonly system_path=/usr/bin:/bin:/usr/sbin:/sbin
readonly official_url=https://raw.githubusercontent.com/Homebrew/install/HEAD/uninstall.sh
readonly official_help=https://docs.brew.sh/FAQ#how-do-i-uninstall-homebrew

stage() { printf '\n==> %s\n' "$*"; }
error() { printf 'suitup delete: %s\n' "$*" >&2; }
exists() { [[ -e "$1" || -L "$1" ]]; }

usage() {
  printf '%s\n' 'Usage: bash delete.sh [--dry-run]' \
    'With --dry-run: read-only preview of Suitup cleanup and Homebrew.' \
    'Without options: review the full cleanup and confirm on a controlling terminal.'
}

home_path_is_safe() {
  local path="$1" type="${2:-file}" relative component parent="$user_home"
  [[ "$path" == "$user_home/"* ]] || return 1
  relative="${path#"$user_home/"}"
  case "/$relative/" in
    *//*|*/./*|*/../*) return 1 ;;
  esac
  while [[ "$relative" == */* ]]; do
    component="${relative%%/*}"
    parent="$parent/$component"
    [[ ! -L "$parent" ]] || return 1
    relative="${relative#*/}"
  done
  [[ "$type" == link || ! -L "$path" ]]
}

note_path() { printf '  [%s] %q — %s\n' "$1" "$2" "$3"; }
fingerprint() { /usr/bin/stat -f '%d:%i:%p:%u:%z:%m:%c' "$1"; }

add_removal() {
  local certainty="$1" path="$2" type="$3" evidence="$4" stamp owner index
  if ! home_path_is_safe "$path" "$type" ||
     [[ "$type" != link && ! -O "$path" ]] ||
     ! stamp="$(fingerprint "$path")"; then
    note_path keep "$path" 'Linked, inaccessible, or owned by another user.'
    return
  fi
  owner="${stamp#*:*:*:}"
  if [[ "${owner%%:*}" != "$EUID" ]]; then
    note_path keep "$path" 'Owned by another user.'
    return
  fi
  for (( index=0; index<${#review_paths[@]}; index++ )); do
    [[ "${review_paths[index]}" != "$path" ]] || return 0
  done
  note_path "$certainty" "$path" "$evidence"
  review_paths[index]="$path"
  review_types[index]="$type"
  review_stamps[index]="$stamp"
  review_certainty[index]="$certainty"
}

hash_file() {
  local digest
  digest="$(/usr/bin/env -i PATH="$system_path" /usr/bin/shasum -a 256 <"$1")" || return 1
  printf '%s' "${digest%% *}"
}

inspect_exact_file() {
  local path="$1" expected="$2" id="${3:-}" digest
  exists "$path" || return 0
  if ! home_path_is_safe "$path" || [[ ! -f "$path" || ! -r "$path" ]]; then
    note_path keep "$path" 'Not a readable regular file at a safe path.'
    return
  fi
  digest="$(hash_file "$path")" || return
  if [[ " $expected " != *" $digest "* ]]; then
    note_path keep "$path" 'Contents differ from the shipped file; may be personal or from another version.'
  elif [[ -z "$id" ]]; then
    add_removal owned "$path" file 'Exact bytes of a shipped Suitup file.'
  else
    identified_candidate "$path" file "$id" 'Exact match to the source bytes used by Suitup.'
  fi
}

saved_selection() {
  local id
  for id in $1; do
    [[ " $saved_ids " == *" $id "* ]] && return 0
  done
  return 1
}

identified_candidate() {
  local path="$1" type="$2" id="$3" evidence="$4"
  if saved_selection "$id"; then
    add_removal review "$path" "$type" "$evidence Selected in setup; may predate Suitup."
  else
    note_path keep "$path" "$evidence No matching saved selection."
  fi
}

read_selection() {
  local version entries
  saved_ids='' valid_state=no
  if home_path_is_safe "$state_file" && [[ -f "$state_file" && -O "$state_file" && -r "$state_file" ]]; then
    version="$(/usr/bin/plutil -extract version raw -expect integer -o - -- "$state_file" 2>/dev/null)" || version=''
    if [[ "$version" == 1 ]] &&
       entries="$(/usr/bin/plutil -extract selectedIds xml1 -expect array -o - -- "$state_file" 2>/dev/null)"; then
      valid_state=yes
      saved_ids="$(printf '%s\n' "$entries" |
        /usr/bin/sed -n 's/^	<string>\([A-Za-z0-9_-]*\)<\/string>$/\1/p' |
        /usr/bin/tr '\n' ' ')"
    fi
  fi
  if [[ "$valid_state" == yes ]]; then
    printf '%s\n' '  Found Suitup saved choices (these record selection, not installation).'
  else
    printf '%s\n' '  No valid saved choices. Independently installed or reused software will be left in place.'
  fi
}

open_confirmation_terminal() {
  if (( EUID == 0 )); then
    error "Run as your usual macOS user, without sudo."
    return 2
  fi
  if ! { exec 3<>/dev/tty; } 2>/dev/null || [[ ! -t 3 ]]; then
    error "Cleanup requires a controlling terminal. Nothing was removed."
    return 2
  fi
}

confirm() {
  local phrase="$1" purpose="$2" reply
  printf '%s\nType %s to continue: ' "$purpose" "$phrase" >&3 &&
    IFS= read -r reply <&3 && [[ "$reply" == "$phrase" ]]
}

apply_reviewed_paths() {
  local include_review="$1" index path stamp type result=0 quarantine='' destination
  stage "Move reviewed paths out of active locations"
  for (( index=0; index<${#review_paths[@]}; index++ )); do
    [[ "${review_certainty[index]}" != review || "$include_review" == yes ]] || continue
    path="${review_paths[index]}"
    if [[ "$path" == "$state_file" && ( "$include_review" != yes || "$result" != 0 ) ]]; then
      note_path keep "$path" 'Saved choices kept for any items not moved.'
      continue
    fi
    type="${review_types[index]}"
    if ! home_path_is_safe "$path" "$type" || ! stamp="$(fingerprint "$path")" ||
       [[ "$stamp" != "${review_stamps[index]}" ]]; then
      note_path keep "$path" 'Changed after review; skipped.'
      result=1
      continue
    fi
    if [[ -z "$quarantine" ]]; then
      quarantine="$(/usr/bin/mktemp -d "$user_home/.suitup-delete.XXXXXX")" || return 1
      printf '  Recovery directory: %q\n  Recovery manifest: %q\n' "$quarantine" "$quarantine/manifest.txt"
      printf 'Original path\tRecovery path (shell-escaped)\n' >"$quarantine/manifest.txt" || return 1
    fi
    if [[ "${stamp%%:*}" != "$(/usr/bin/stat -f '%d' "$quarantine")" ]]; then
      note_path keep "$path" 'Different filesystem; no reversible move was attempted.'
      result=1
      continue
    fi
    destination="$quarantine/$((index + 1))"
    printf '%q\t%q\n' "$path" "$destination" >>"$quarantine/manifest.txt" || return 1
    if ! /bin/mv -- "$path" "$destination" || exists "$path" || ! exists "$destination"; then
      note_path remaining "$path" 'Move did not complete; check the recovery directory.'
      result=1
    else
      note_path moved "$path" "$destination"
    fi
  done
  return "$result"
}

plist_field() {
  /usr/bin/plutil -extract "$1" raw -expect string -o - -- "$2" 2>/dev/null
}

inspect_setup_files() {
  local relative digest
  stage "Check shipped shell, Ghostty, and tool configuration"
  # SHA-256 of the shipped v3 files and the generated appearance variants.
  while read -r relative digest; do
    inspect_exact_file "$user_home/$relative" "$digest"
  done <<'FILES'
.zshrc bc04c2a0891afc8ec0cf2c9704f095e9f14c3f1f295d1c63e92d42878eb0f3e2 9bfd4bda8902f3e61138d9c73023b9d606b464b6e9257b96f55a8fff477b8ef6
.zprofile 01242a9fb310a913015ec025854db6830c5fc359bbfa4534e26ad32ca8655c05
.zshenv 08632c9dadb262b6fac73188768e7404b153976063938e48470934c4710320ba
.config/zsh/core/env.zsh 211ba7796bee02eb30b6286426c3c71e9635edd14ae0c9327222c913eda9d7bd
.config/zsh/core/options.zsh 1d707c925fdaaf366db1a25d6bfd706dc74e1494099cf005e3bb86e1c67002fc
.config/zsh/core/paths.zsh d4d29c3771c867ffe7d0ffca9dd7a95d76d1619f9d79cae933d6a75cc2c1e7b2
.config/zsh/core/perf.zsh 362ca511ecea6a093b38c72768ad598e411d36cc8a30bda2da20c01b35ef2841
.config/zsh/shared/aliases.zsh 6d6c7c11ba0937503122fac9f2f1c97ea8467e5e8d1a2b64fb4d22efe16d8669
.config/zsh/shared/completion.zsh 23f8145b49b3ba02f30f78ef4b53c904bba02f8247a49d3fd22c4410a367b994
.config/zsh/shared/highlighting.zsh 3750f7db6bd776edc28dc503f0d347ebdc2f3b89d09ec74d8ddd1548c913eba2
.config/zsh/shared/omz.zsh 09b309627fc819d964b2e3a1297e4eadbfa31b9411fa7e7d073fcb4b39efe762
.config/zsh/shared/plugin-manager.zsh 5eaeea408403d742c8e10a7b311d11c5f7773d58c0609477ac088012cbcfee20 47321ed1404c84a8556c3ae4a5ae38c46eee647b326d63de2f32a89fc21e4f8b
.config/zsh/shared/plugins-standalone.zsh 443d44bf1e140a2a6df9665e17898a9ed6316c0a1eba9f646559feda3d01ef0b
.config/zsh/shared/plugins.zsh 950a43818a77a942ca8774e57337a30a68d66817b486830acf1a22b0be80d83b bf819b861133f2982e686b4e7bcce8909eb74d4d957e40871e9291912bdc3d1e
.config/zsh/shared/prompt.zsh c6f06420c96001aec79d5d1f437290e312475986d58fc7ebc847293beadc1f7a 2b0fd507c0f48af16bbc28a2941a67b00205d4fa764a75649bd8c3ce8ee7db1d 4f2a0f54b0cc9ea27ae303191c620118b42933b5f3ffbf9daea0d3ca4cda69af e978025e7570ac696482d600a237bccd06cfbfdd045781f7a9a17708dfd84667
.config/zsh/shared/startup.zsh abfe730446d86cda0e399744bcf4434a85480b8d8bc25e5a6c52840c5d41e14d ed471283d8d9c54a0caada33a54d300dc9438352d99da238965540fb429396df
.config/zsh/shared/syntax-highlighting.zsh 69dd0b2e2d27bf906b2bc85e4a6928d88afc5c672626629b387e09e120650516
.config/zsh/shared/tools/_loader.zsh 7c7ce8e9b60ba59cf1709053c639f8e0aa9b2d44a0c782f8763d92aaba8e51aa
.config/zsh/shared/tools/atuin.zsh 93e8f41be3772855a493573cb240462eaec4dad569307ae99305f5a05cfec5e5
.config/zsh/shared/tools/bun.zsh 4d3a490cf7afda2a93b114dc1ba4993c869f49cebaada68fdafa1020ba667151
.config/zsh/shared/tools/fzf.zsh 50bb0ba7bcdd66a2a39d8cbdd90f24fb7a0d39e219c7575f4a66adb567e0d3d4
.config/zsh/shared/tools/runtime.zsh c9ad44f84ef65012082bd4675385d1a45e2d5d0b9a1d7166fa4162db9b3c49d6
.config/zsh/shared/tools.zsh b72e9db940578f34505668534b1a7a5e366bac4c7d380416284f44ae27c9eb47
.config/ghostty/config a9c8d0bba40bab1e0c0e7f11b9974433add0557d5c9f31fab35d40ddfbf46b9a
.config/ghostty/conf.d/appearance.conf a5f7f2b640a2a4df3420e3e1ea392099b7ae550a8bc66e60133ca6f34f2e24db 8ee16f2e7e13c1a2deaa0471d2dc7ac112c6e06cbf667b77612c3f9a104a3f2a c310a4afb7cc2fda583c30f5a6544e6507a66725f1e6c03b32e2557813a9a0fc 6517e8cc084ef39b67bfac2a4d1ad1d56e66238329ed48979f0eda3735cfc6ca 65900e8f83c582ea7e4819b96f6bba08b6c9872de17aa14354e65d396284609f 71c6e3f51519b3216d6f4b407e42655bb9aa3e43caad5e6330aabcdff3c48b74 49a714fb8238341d42bcdbeb64205902de3ab4f43fbcf1228261ce0c5da8aae5 6efb7097d6860b27c824aa6bf249b58c8dd4eef530069d6a86addfd11c0aa881
.config/ghostty/conf.d/general.conf 5969dbe3d42f70e2e75533f02de477c93f86839151a4f5c2a4d10de519ac6ecd
.config/ghostty/conf.d/keybindings.conf 51184e66c491d27657e26fc9d4602b4b40c09526e13f1b1eefa04c29f456700f
.config/ghostty/conf.d/window.conf ed06af074d107198bf67b63058a890f0122bd6a88ee802a99c78d9fc9405b435
.config/ghostty/themes/suitup 422c576ad1ffee907d078b79a758a278f0542eeb87fbc7fc6471782c64734cc5
FILES
  inspect_exact_file "$user_home/.czrc" 24d874caf85a251d3b48a4484233c85aec12f2c59b43525b146105ee43c7c542 git-cz
  inspect_exact_file "$user_home/Library/Preferences/com.lwouis.alt-tab-macos.plist" \
    e1f1e7f8d4cdf79391d8fcf145f6193c009744b7c07ef997508580bf1417dda3 alttab
}

inspect_fonts() {
  local id face digest
  stage "Check Suitup font faces in $user_home/Library/Fonts"
  # The old combined preset included only Neon and Argon.
  while read -r id face digest; do
    case "$id" in
      font-monaspace-neon|font-monaspace-argon) id="$id font-monaspace" ;;
    esac
    inspect_exact_file "$user_home/Library/Fonts/$face" "$digest" "$id"
    if exists "/Library/Fonts/$face"; then
      note_path keep "/Library/Fonts/$face" 'Shared system font.'
    fi
  done <<'FONTS'
font-maple-mono-nf-cn MapleMono-NF-CN-Regular.ttf 8b4f149beaead3eac78ffb84adf31513ebf06fe6dbc6e181ccd9debad3c70f1a
font-maple-mono-nf-cn MapleMono-NF-CN-Bold.ttf 25a3c344f0d915e443bd09339ef512f9cade14c2200612a37e6b8e8261940152
font-maple-mono-nf-cn MapleMono-NF-CN-Italic.ttf 01bdec5ec238ad782eeb64fb9fbb9672881021744151b6d56436d79a72fc8973
font-maple-mono-nf-cn MapleMono-NF-CN-BoldItalic.ttf f53c924bab11bc5e9693867a223ac0a9b64e5614d4c85bb733e41b1caebd73ae
font-monaspace-neon MonaspaceNeon-Regular.otf 0daf2cd6cbd780b1a9426cb25c17e80f22844051f988a5133ad54b2751b0b8af
font-monaspace-neon MonaspaceNeon-Bold.otf 9ff6e131e139c73fe67d1cc045a8a536078fa56cd2c69ee33f0475238a8a9609
font-monaspace-neon MonaspaceNeon-Italic.otf 8bf31d46a42df399444d2a5a16095cc706cbf20bc6637af4a251b5958b02cdbc
font-monaspace-neon MonaspaceNeon-BoldItalic.otf 6a6bc24aefa327ec73991ca4f93d764cfc19209a3f34252fa6c2ffb5da41a4e8
font-monaspace-argon MonaspaceArgon-Regular.otf a7e654dc999fc368bf9721f9c1369606503b3ce278874b1aa161e6ee6c1706ad
font-monaspace-argon MonaspaceArgon-Bold.otf 62346369af981fc7ebc7e6b26dbb7e5d5d3f5ad59aebf845a6912078576b1c5b
font-monaspace-argon MonaspaceArgon-Italic.otf 9f4627d78cbeb800e683e898b006e1dfb658bf07d72778cc084746e53f4ce5b1
font-monaspace-argon MonaspaceArgon-BoldItalic.otf 33b4a80454343bca56a6cd687be8d282e72bdf53eb7c62b8ee06bd70d72f10f5
font-monaspace-krypton MonaspaceKrypton-Regular.otf eb8fcc2eb3fef3a8c1f5428e52379fc9badede6eb1f08c4f6d152fc496965e92
font-monaspace-krypton MonaspaceKrypton-Bold.otf e5003e900643f1661fac362e71fd8be6ad04c0ff22af6ccf73a85c56235cf463
font-monaspace-krypton MonaspaceKrypton-Italic.otf 6e8a69b9efeb8f90ae2c35e89e6ef92e9de5562bd17b12ea546718741846db1d
font-monaspace-krypton MonaspaceKrypton-BoldItalic.otf 681b86d42b4a25bee554b91417f384ee9e2b75807d70816eefd249d32318b6e1
font-monaspace-radon MonaspaceRadon-Regular.otf 08f34b2865c89fb04900bfa6573513493359270dc5a9497769be6fc447d5d0b8
font-monaspace-radon MonaspaceRadon-Bold.otf 22b144cf8308b1ad78cd3c56d9a5d3aa939d51efe293b65898c18504a527c87e
font-monaspace-radon MonaspaceRadon-Italic.otf badc7671caab45646fae5665c307c99fe87efc5e99a5e5b54246de0cdb27b30f
font-monaspace-radon MonaspaceRadon-BoldItalic.otf 261faf6549a5a0a6eebcc84dda4dfe1b0e4ebf6349b6ffa642a90e0b7e42c43b
font-monaspace-xenon MonaspaceXenon-Regular.otf 59535a868f21a992ff2c86daea6927ed255d1dbf77aac022491fa77d63732345
font-monaspace-xenon MonaspaceXenon-Bold.otf c56778a7136b41f79797259529a810b89e82b44d43c5cfbfde6719e163b05935
font-monaspace-xenon MonaspaceXenon-Italic.otf ad5eac846f825a79319c6ac101834403c6bfc7de1b21f753c126a2c8fcae3826
font-monaspace-xenon MonaspaceXenon-BoldItalic.otf bc70252c22f2e2128b90113a6e49a2dcfc1486ced6b661603ae14170bc69edde
FONTS
}

inspect_suitup_install() {
  local app marker manifest version launcher="$user_home/.local/bin/suitup" recognized=0 runtime body
  local launcher_header=$'#!/bin/sh\n# suitup-managed launcher\n'
  local launcher_exec='^exec "/[^"]+" "/[^"]+/suitup/app/v[^"/]+/src/cli\.js" "\$@"$'
  stage "Check Suitup launcher and private bootstrap files"
  if home_path_is_safe "$data_home/suitup/app"; then
    for app in "$data_home/suitup/app"/v*; do
      exists "$app" || continue
      marker="$app/.suitup-archive"
      manifest="$app/package.json"
      if home_path_is_safe "$marker" && home_path_is_safe "$manifest" &&
         home_path_is_safe "$app/src/cli.js" && [[ -f "$app/src/cli.js" && -f "$marker" && -f "$manifest" ]] &&
         /usr/bin/grep -Eq '^[[:xdigit:]]{64}$' "$marker" &&
         [[ "$(plist_field name "$manifest")" == suitup ]] &&
         version="$(plist_field version "$manifest")" && [[ "${app##*/}" == "v$version" ]]; then
        add_removal owned "$app" directory 'Suitup bootstrap archive marker and package identity.'
        recognized=1
      else
        note_path keep "$app" 'Missing or unrecognized Suitup bootstrap identity.'
      fi
    done
  fi
  if exists "$launcher"; then
    if home_path_is_safe "$launcher" && [[ -f "$launcher" && -r "$launcher" ]] &&
       body="$(<"$launcher")" && [[ "$body" == "$launcher_header"* &&
       "${body#"$launcher_header"}" != *$'\n'* && "${body#"$launcher_header"}" =~ $launcher_exec ]]; then
      add_removal owned "$launcher" file 'Suitup bootstrap marker and generated launcher format.'
      recognized=1
    else
      note_path keep "$launcher" 'Does not match the generated Suitup launcher; it may have been edited.'
    fi
  fi
  if (( recognized )); then
    for runtime in "$data_home/suitup/runtime/node-v26.13.1-darwin-arm64" \
                   "$data_home/suitup/runtime/node-v26.13.1-darwin-x64"; do
      if home_path_is_safe "$runtime/bin/node" && [[ -f "$runtime/bin/node" && -x "$runtime/bin/node" ]] &&
         home_path_is_safe "$runtime/include/node/node_version.h" && [[ -f "$runtime/include/node/node_version.h" ]]; then
        add_removal owned "$runtime" directory 'Pinned Node distribution in Suitup private bootstrap runtime.'
      fi
    done
    if home_path_is_safe "$data_home/suitup/npm/cache" && [[ -d "$data_home/suitup/npm/cache" ]]; then
      add_removal owned "$data_home/suitup/npm/cache" directory 'Private bootstrap npm cache.'
    fi
    for manifest in "$data_home/suitup/npm/npmrc" "$data_home/suitup/npm/npm-globalrc"; do
      if home_path_is_safe "$manifest" && [[ -f "$manifest" && ! -s "$manifest" ]]; then
        add_removal owned "$manifest" file 'Empty npm configuration created by the Suitup bootstrap.'
      elif exists "$manifest"; then
        note_path keep "$manifest" 'Nonempty or linked npm configuration.'
      fi
    done
  fi
}

inspect_link() {
  local path="$1" expected="$2" id="$3" alternative="${4:-}" target
  exists "$path" || return 0
  if home_path_is_safe "$path" link && [[ -L "$path" ]] &&
     target="$(/usr/bin/readlink "$path")" &&
     [[ "$target" == "$expected" || "$target" == "$alternative" ]]; then
    identified_candidate "$path" link "$id" 'Exact installer command link.'
  else
    note_path keep "$path" 'Unrecognized command link or path.'
  fi
}

valid_bundle() {
  local path="$1" expected="$2" plist="$1/Contents/Info.plist" identity executable
  [[ -d "$path" && ! -L "$path" && ! -L "$path/Contents" &&
     ! -L "$path/Contents/MacOS" && -f "$plist" && ! -L "$plist" ]] || return 1
  identity="$(plist_field CFBundleIdentifier "$plist")" || return 1
  [[ " $expected " == *" $identity "* ]] || return 1
  executable="$(plist_field CFBundleExecutable "$plist")" || return 1
  case "$executable" in ''|.|..|*/*) return 1 ;; esac
  [[ -f "$path/Contents/MacOS/$executable" && -x "$path/Contents/MacOS/$executable" &&
     ! -L "$path/Contents/MacOS/$executable" ]]
}

inspect_app() {
  local path="$1" id="$2" expected="$3"
  exists "$path" || return 0
  if home_path_is_safe "$path" && valid_bundle "$path" "$expected"; then
    identified_candidate "$path" directory "$id" "Matching application bundle ID: $(plist_field CFBundleIdentifier "$path/Contents/Info.plist")."
  else
    note_path keep "$path" 'Unrecognized bundle or linked path.'
  fi
}

inspect_apps() {
  local ids bundle name apps="$user_home/Applications" shuttle="$user_home/Applications/Loomhand" vscode path
  local shuttle_prefix="$user_home/.local"
  stage "Check user application bundles (shared apps are kept)"
  if [[ -n "${SUITUP_APPLICATIONS_DIR:-}" && "${SUITUP_APPLICATIONS_DIR%/}" != "$apps" ]]; then
    if home_path_is_safe "${SUITUP_APPLICATIONS_DIR%/}"; then
      apps="${SUITUP_APPLICATIONS_DIR%/}"
      printf '  Checking configured applications directory: %q\n' "$apps"
    else
      note_path keep "$SUITUP_APPLICATIONS_DIR" 'Override outside the home or linked.'
    fi
  fi
  if [[ -n "${SHUTTLE_APP_DIR:-}" && "${SHUTTLE_APP_DIR%/}" != "$shuttle" ]]; then
    if home_path_is_safe "${SHUTTLE_APP_DIR%/}"; then
      shuttle="${SHUTTLE_APP_DIR%/}"
    else
      note_path keep "$SHUTTLE_APP_DIR" 'Shuttle override outside the home or linked.'
    fi
  fi
  if [[ -n "${SHUTTLE_PREFIX:-}" && "${SHUTTLE_PREFIX%/}" != "$shuttle_prefix" ]]; then
    if home_path_is_safe "${SHUTTLE_PREFIX%/}"; then
      shuttle_prefix="${SHUTTLE_PREFIX%/}"
    else
      note_path keep "$SHUTTLE_PREFIX" 'Shuttle command prefix outside the home or linked.'
    fi
  fi
  # Links are reviewed and moved before their bundle targets.
  vscode="$apps/Visual Studio Code.app"
  if home_path_is_safe "$vscode" && valid_bundle "$vscode" com.microsoft.VSCode; then
    inspect_link "$user_home/.local/bin/code" "$vscode/Contents/Resources/app/bin/code" vscode-code
  elif valid_bundle "/Applications/Visual Studio Code.app" com.microsoft.VSCode; then
    inspect_link "$user_home/.local/bin/code" \
      "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" vscode-code
  elif exists "$user_home/.local/bin/code"; then
    note_path keep "$user_home/.local/bin/code" 'No matching VS Code bundle verified.'
  fi
  if home_path_is_safe "$shuttle/Shuttle.app" && valid_bundle "$shuttle/Shuttle.app" io.github.loomhand.shuttle; then
    inspect_link "$shuttle_prefix/bin/shuttle" "$shuttle/Shuttle.app/Contents/MacOS/shuttle" shuttle
  elif exists "$shuttle_prefix/bin/shuttle"; then
    note_path keep "$shuttle_prefix/bin/shuttle" 'No matching Shuttle bundle verified.'
  fi
  inspect_app "$shuttle/Shuttle.app" shuttle io.github.loomhand.shuttle
  while IFS='|' read -r ids bundle name; do
    inspect_app "$apps/$name" "$ids" "$bundle"
    if [[ "$apps" != "$user_home/Applications" ]]; then
      inspect_app "$user_home/Applications/$name" "$ids" "$bundle"
    fi
    if exists "/Applications/$name"; then
      note_path keep "/Applications/$name" 'Shared application location.'
    fi
  done <<'APPS'
ghostty-app ghostty-config ghostty-theme|com.mitchellh.ghostty|Ghostty.app
openchamber-desktop|ai.opencode.openchamber dev.openchamber.desktop|OpenChamber.app
vscode-app vscode-code|com.microsoft.VSCode|Visual Studio Code.app
chrome-app|com.google.Chrome|Google Chrome.app
obsidian-app|md.obsidian|Obsidian.app
raycast|com.raycast.macos|Raycast.app
iina-app|com.colliderli.iina|IINA.app
keka-app|com.aone.keka|Keka.app
paper|com.w.paper|pap.er.app
snipaste-app|com.Snipaste|Snipaste.app
bitwarden-app|com.bitwarden.desktop|Bitwarden.app
alttab alttab-app|com.lwouis.alt-tab-macos|AltTab.app
itsycal|com.mowglii.ItsycalApp|Itsycal.app
APPS
  for path in "$apps" /Applications; do
    [[ "$path" == /Applications ]] || home_path_is_safe "$path" || continue
    for name in "$path"/Alfred.app "$path"/Alfred\ [0-9]*.app; do
      exists "$name" || continue
      [[ "${name##*/}" == Alfred.app || "${name##*/}" =~ ^Alfred\ [0-9]+[.]app$ ]] || continue
      if [[ "$path" == /Applications ]]; then
        note_path keep "$name" 'Shared application location.'
      else
        inspect_app "$name" alfred-app com.runningwithcrayons.Alfred
      fi
    done
  done
}

inspect_npm_package() {
  local id="$1" name="$2" expected="$3" npm_prefix="$4" command bin destination version
  shift 4
  local path="$npm_prefix/lib/node_modules/$name"
  local pkg="$path/package.json"
  exists "$path" || return 0
  if ! home_path_is_safe "$pkg" || [[ ! -f "$pkg" ]] ||
     [[ "$(plist_field name "$pkg")" != "$name" ]] ||
     ! version="$(plist_field version "$pkg")" ||
     [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+[a-zA-Z0-9.+-]*$ ||
        ( "$expected" != any && "$version" != "$expected" ) ]]; then
    note_path keep "$path" 'Unrecognized npm package identity or version.'
    return
  fi
  for command in "$@"; do
    bin="$(plist_field "bin.$command" "$pkg" || plist_field bin "$pkg")" || bin=''
    bin="${bin#./}"
    destination="$path/$bin"
    if [[ -n "$bin" ]] && home_path_is_safe "$destination" && [[ -f "$destination" ]]; then
      inspect_link "$npm_prefix/bin/$command" "$destination" "$id" "../lib/node_modules/$name/$bin"
    elif exists "$npm_prefix/bin/$command"; then
      note_path keep "$npm_prefix/bin/$command" 'No matching command in the package manifest.'
    fi
  done
  identified_candidate "$path" directory "$id" "npm package $name $version."
}

inspect_binary() {
  local id="$1" path="$2" expected="$3" digest
  exists "$path" || return 1
  if ! home_path_is_safe "$path" || [[ ! -f "$path" || ! -x "$path" ]] ||
     ! digest="$(hash_file "$path")" || [[ " $expected " != *" $digest "* ]]; then
    note_path keep "$path" 'Executable does not match the supported pinned release.'
    return 1
  fi
  identified_candidate "$path" file "$id" 'Exact release executable used by the installer.'
}

inspect_cli_tools() {
  local id binary hashes bun="$bun_home/bin/bun"
  local npm_prefix="$user_home/.local" opencode_prefix="$user_home/.local/share/suitup-opencode"
  stage "Check command-line tools and exact npm packages"
  while read -r id binary hashes; do
    inspect_binary "$id" "$user_home/.local/bin/$binary" "$hashes" || :
  done <<'TOOLS'
bat bat b20f90f42c81a79f73aacfbb6c0cdaf3e4ebe20c6da03c3112102418b9ec1476 9284167d874aa211a6605a3ec0efdcb8fbcb1b63d3d5bef3ddf98d7601d1673e
fzf fzf 51673b42f93c06c9e56087d2a7ffaba7cd157d11cde1b3a311810aeeaf53b1f7 fb8fe7b00b5581d586996e7feb44b2187049309f682741cd4ef91a5a1008e41a
fd fd e913dd665759feeb4572896c87b8052e6d55989e35a412c1dd9ce60e1e0e5791 3060edfa6cc9e2c240e96b2d766ef8050d9b56e1325a32fe41991614dd5ced20
atuin atuin 4901ec71e5dea3106b9f463fd7a5ecb6ca3029559f0f12b9e4e597195449af97 8c0a30c986f01fafe322170be00cf7f35bfbd912cbcf39ab2e5ad3aefca95339
zoxide zoxide 10164141fc2d49a12ca9434e3a5b9ca6206d0d30e17ca7b6f573bd63cfc70bb6 df95aa58615d551ce6793a2be3f0ae0702ed2ffab7aa0f882ee18cb5f512711b
ripgrep rg de3a7aa933fb5f2ddfcbf6043b4276fe59d0df08bc91d9003e64050e834e4b24 dabb6baa856f1c84690d87485618f536d13412fab097057390cce46988832cb4
gh gh 0a46446a5eb024301670cde2fc78025e5489849809bc3597234a9a01b08e18ff 77b48ef833beeebc9f0e1692d6fda27a7587e1b35b68e82b592be9bb973d633b
TOOLS
  if inspect_binary bun "$bun" 'e2984124f1514e1e6bbda20adedbf07a02c443c6a5828853a15c7c7abf78e19f 88f97645b270aef20f9f9442f1658461cab3e7128e658af4615144e3396f084a'; then
    inspect_link "$user_home/.local/bin/bun" "$bun" bun
  elif exists "$user_home/.local/bin/bun"; then
    note_path keep "$user_home/.local/bin/bun" 'No matching pinned Bun binary verified.'
  fi
  inspect_npm_package pnpm pnpm 11.21.0 "$npm_prefix" pnpm pnpx
  inspect_npm_package commitizen commitizen 4.3.1 "$npm_prefix" cz git-cz
  inspect_npm_package commitizen cz-conventional-changelog 3.3.0 "$npm_prefix"
  if [[ "$(/usr/bin/readlink "$npm_prefix/bin/opencode" 2>/dev/null)" == "$opencode_prefix/bin/opencode" ]]; then
    inspect_link "$npm_prefix/bin/opencode" "$opencode_prefix/bin/opencode" opencode-tui
    inspect_npm_package opencode-tui opencode-ai any "$npm_prefix"
  else
    inspect_npm_package opencode-tui opencode-ai any "$npm_prefix" opencode
  fi
  inspect_npm_package opencode-tui @opencode/cli any "$opencode_prefix" opencode opencode2
  inspect_npm_package codex @openai/codex any "$npm_prefix" codex
  inspect_fnm_and_mole
}

inspect_fnm_and_mole() {
  local path fnm fnm_verified=no
  fnm="$fnm_home/fnm"
  for path in "$fnm" "$user_home/.local/bin/fnm"; do
    exists "$path" || continue
    if [[ "$path" == "$user_home/.local/bin/fnm" && -L "$path" && "$fnm_verified" == yes ]]; then
      inspect_link "$path" "$fnm" fnm-node
    elif home_path_is_safe "$path" && [[ -f "$path" && -x "$path" ]] &&
         LC_ALL=C /usr/bin/grep -aqF 'FNM_MULTISHELL_PATH' "$path" &&
         LC_ALL=C /usr/bin/grep -aqF 'node-versions' "$path"; then
      identified_candidate "$path" file fnm-node 'fnm executable at the supported install location.'
      [[ "$path" != "$fnm" ]] || fnm_verified=yes
    else
      note_path keep "$path" 'Unrecognized fnm executable.'
    fi
  done

  local mo="$user_home/.local/bin/mo" mole="$user_home/.local/bin/mole"
  if home_path_is_safe "$mole" && [[ -f "$mole" && -x "$mole" ]] &&
     /usr/bin/grep -Eq '^VERSION="[^"]+"$' "$mole" &&
     /usr/bin/grep -Fq 'lib/core/common.sh' "$mole" &&
     /usr/bin/grep -Fq 'Mole' "$mole"; then
    if home_path_is_safe "$mo" && [[ -f "$mo" && -x "$mo" ]] &&
       /usr/bin/grep -Fxq 'exec "$SCRIPT_DIR/mole" "$@"' "$mo"; then
      identified_candidate "$mo" file mole 'Recognized Mole alias script.'
    elif exists "$mo"; then
      note_path keep "$mo" 'Unrecognized Mole alias script.'
    fi
    identified_candidate "$mole" file mole 'Recognized Mole entry script.'
  elif exists "$mo" || exists "$mole"; then
    note_path keep "$mo" 'Mole entry point could not be verified.'
  fi
}

inspect_git_clone() {
  local path="$1" id="$2" project="$3" main_file="$4" config="$1/.git/config"
  exists "$path" || return 0
  if home_path_is_safe "$config" && home_path_is_safe "$path/$main_file" && [[ -f "$config" && -f "$path/$main_file" ]] &&
     /usr/bin/grep -Eq "^[[:space:]]*url[[:space:]]*=[[:space:]]*https://github[.]com/$project([.]git)?[[:space:]]*$" "$config"; then
    identified_candidate "$path" directory "$id" "Known plugin clone with upstream $project."
  else
    note_path keep "$path" 'Clone identity could not be verified.'
  fi
}

inspect_plugins() {
  local standalone="$data_home/suitup/zsh-plugins" zinit="$data_home/zinit" plugin id zsh_custom
  stage "Check known Zsh plugin clones"
  inspect_git_clone "$zinit/zinit.git" 'zinit zsh-autosuggestions zsh-syntax-highlighting' \
    zdharma-continuum/zinit zinit.zsh
  for id in zsh-autosuggestions zsh-syntax-highlighting; do
    inspect_git_clone "$standalone/$id" "$id" "zsh-users/$id" "$id.zsh"
    inspect_git_clone "$zinit/plugins/zsh-users---$id" "$id" "zsh-users/$id" "$id.zsh"
  done
  zsh_custom="${ZSH_CUSTOM:-${ZSH:-$user_home/.oh-my-zsh}/custom}"
  for plugin in "$standalone/powerlevel10k" "$zinit/plugins/romkatv---powerlevel10k" \
                "$zsh_custom/themes/powerlevel10k"; do
    inspect_git_clone "$plugin" p10k romkatv/powerlevel10k powerlevel10k.zsh-theme
  done
  if exists "${ZSH:-$user_home/.oh-my-zsh}"; then
    note_path keep "${ZSH:-$user_home/.oh-my-zsh}" 'Oh My Zsh root may contain personal custom plugins, themes and settings.'
  fi
}

report_retained() {
  local path backup selected dock_backup=no
  stage "Data and preferences kept"
  for path in "$fnm_home" "$bun_home" "$pnpm_home" "$user_home/.config/mole" \
              "$user_home/.config/opencode" "$user_home/.config/zsh/local" "$user_home/.p10k.zsh"; do
    if exists "$path"; then
      note_path keep "$path" 'Only exact items independently listed above can move; other contents may be personal.'
    fi
  done
  if home_path_is_safe "$state_home/suitup/backups"; then
    for backup in "$state_home/suitup/backups"/dock-*/com.apple.dock.plist; do
      [[ -f "$backup" ]] || continue
      dock_backup=yes
      if home_path_is_safe "$backup" && /usr/bin/plutil -lint -s -- "$backup"; then
        note_path keep "$backup" 'Dock backup. Use it for a manual restore only after checking for newer Dock changes.'
      else
        note_path keep "$backup" 'Unverified Dock backup; no restore attempted.'
      fi
    done
  fi
  if [[ "$dock_backup" == no ]] && saved_selection dock-config; then
    printf '%s\n' '  [keep] Dock — no readable Suitup Dock backup was found; current preferences are not changed.'
  fi
  for selected in cursor-size trackpad-tap-to-click trackpad-three-finger-drag; do
    if saved_selection "$selected"; then
      printf '  [keep] %s — no prior value was recorded; adjust in macOS System Settings if needed.\n' "$selected"
    fi
  done
  if saved_selection 'alfred-app raycast'; then
    printf '%s\n' '  [keep] Spotlight keyboard shortcut — no prior value was recorded; adjust in macOS Keyboard settings if needed.'
  fi
  printf '%s\n' '  Accounts, credentials, Apple Command Line Tools, shell history, app data, and other personal files are outside cleanup.'
}

list_directory() (
  unset GLOBIGNORE
  shopt -s nullglob dotglob
  local path="$1" entry
  printf '  %s\n' "$path"
  if [[ -L "$path" ]]; then
    printf '    Symlink (not inspected)\n'
  elif [[ -d "$path" && -r "$path" && -x "$path" ]]; then
    local entries=("$path"/*)
    if (( ${#entries[@]} == 0 )); then
      printf '    Empty\n'
    else
      for entry in "${entries[@]}"; do
        printf '    %q\n' "${entry##*/}"
      done
    fi
  elif exists "$path"; then
    printf '    Not a readable directory\n'
  else
    printf '    Not present\n'
  fi
)

# Check each directory on the way to an upstream removal path. A trailing
# slash also checks the final component, which upstream may treat as a directory.
no_linked_directories() {
  local relative="$1" path="$prefix"
  while [[ "$relative" == */* ]]; do
    path="$path/${relative%%/*}"
    if [[ -L "$path" ]]; then
      error "Symlink in removal path: $path"
      return 1
    fi
    relative="${relative#*/}"
  done
}

verify_prefix() {
  local physical relative entry
  if ! exists "$prefix"; then
    error "$prefix is absent; no recognizable Apple Silicon Homebrew installation."
    return 1
  fi
  if [[ -L "$prefix" ]]; then
    error "$prefix is a symlink; only the real standard prefix is supported."
    return 1
  fi
  physical="$(CDPATH='' cd -P -- "$prefix" 2>/dev/null && pwd -P)"
  if [[ "$physical" != "$prefix" ]]; then
    error "$prefix is not a real directory at the expected path."
    return 1
  fi
  for relative in bin/ Library/Homebrew/ .git/ Cellar/ Caskroom/ Homebrew/ \
    etc/bash_completion.d/ share/doc/ share/man/man1/ share/zsh/site-functions/ \
    share/fish/vendor_completions.d/ var/homebrew
  do
    no_linked_directories "$relative" || return 1
  done
  if [[ ! -f "$prefix/bin/brew" || ! -x "$prefix/bin/brew" || -L "$prefix/bin/brew" ]]; then
    error "Homebrew identity is unproven: $prefix/bin/brew is missing or is not a regular executable."
    return 1
  fi
  if [[ ! -f "$prefix/Library/Homebrew/brew.sh" || -L "$prefix/Library/Homebrew/brew.sh" ]]; then
    error "Homebrew identity is unproven: $prefix/Library/Homebrew/brew.sh is missing or is not a regular file."
    return 1
  fi
  if [[ ! -f "$prefix/.gitignore" || ! -s "$prefix/.gitignore" ||
        ! -r "$prefix/.gitignore" || -L "$prefix/.gitignore" ]]; then
    error "Missing or unsafe Homebrew removal manifest: $prefix/.gitignore."
    return 1
  fi
  # Upstream derives deletion targets from negated lines in this file.
  while IFS=$' \t\n' read -r entry || [[ -n "$entry" ]]; do
    [[ "$entry" == '!'* ]] || continue
    entry="${entry#\!}"
    entry="${entry#/}"
    entry="${entry%/}"
    case "/$entry/" in
      *//*|*/./*|*/../*|*[!A-Za-z0-9_./*-]*)
        error "Unsafe path in $prefix/.gitignore."
        return 1
        ;;
    esac
    case "$entry" in
      Library|Library/*|bin/brew|completions|docs|manpages|package|\
      .devcontainer|.github|.oss-scanner|.dockerignore|.editorconfig|.gitignore|\
      .irb_config|.ruby-version|.shellcheckrc|.vale.ini|.yardopts|.sublime|.vscode|\
      .cursor|.claude|.codex|CODEOWNERS|CHANGELOG.md|CONTRIBUTING.md|Dockerfile|\
      Dockerfile.test.yml|LICENSE.txt|README.md) ;;
      bin|libexec|share|share/doc) continue ;; # Upstream skips these paths.
      '**/'*) # Upstream treats these gitignore globs as literal paths.
        if exists "$prefix/**"; then
          error "Unexpected literal glob directory in the Homebrew prefix."
          return 1
        fi
        continue
        ;;
      *)
        error "Unrecognized Homebrew removal path in $prefix/.gitignore: $entry."
        return 1
        ;;
    esac
    no_linked_directories "$entry/" || return 1
  done <"$prefix/.gitignore"
  if [[ -L "$paths_dir" ]]; then
    error "Symlink in system path configuration directory: $paths_dir"
    return 1
  fi
}

shared_homebrew_markers() {
  local relative found=1
  for relative in bin/brew Homebrew Library/Homebrew Caskroom; do
    if exists "$shared_prefix/$relative"; then
      printf '  Homebrew-related path at shared prefix: %s\n' "$shared_prefix/$relative"
      found=0
    fi
  done
  return "$found"
}

report_scope() {
  stage "Removal scope for $prefix"
  printf '%s\n' '  Homebrew repository, installed formulae and casks, brew links, and other files/links identified by the official uninstaller.'
  list_directory "$prefix/Cellar"
  list_directory "$prefix/Caskroom"
  local paths_file="$paths_dir/homebrew"
  if [[ -f "$paths_file" && ! -L "$paths_file" ]] &&
     /usr/bin/grep -Fxq "$prefix/bin" "$paths_file"; then
    printf '  Matching system PATH entry: %s\n' "$paths_file"
  fi
  printf '%s\n' '  Homebrew caches and logs are excluded. This does not reset macOS, Command Line Tools, Suitup, or shell configuration.' \
    '  This will remove all formulae and casks at the prefix, including any that predate Suitup.' \
    '  The official uninstaller displays its own file list before asking for confirmation.'
}

check_brew_links() {
  /usr/bin/find "$prefix" -type l -print0 | while IFS= read -r -d '' link; do
    [[ -e "$link" ]] && continue
    case "$link" in
      "$prefix"/Cellar/*|"$prefix"/Caskroom/*|"$prefix"/Library/Homebrew/*) continue ;;
    esac
    note_path keep "$link" 'Dangling symlink outside known package/repository directories.'
    return 1
  done
}

post_check() {
  stage "Check remaining files (read-only)"
  if exists "$prefix" && [[ -L "$prefix" || ! -d "$prefix" || ! -r "$prefix" || ! -x "$prefix" ]]; then
    list_directory "$prefix"
    error "The prefix is no longer a readable real directory; remaining files could not be verified."
    return 1
  fi
  local relative result=0
  for relative in bin Library; do
    if exists "$prefix/$relative" &&
       [[ -L "$prefix/$relative" || ! -d "$prefix/$relative" || ! -x "$prefix/$relative" ]]; then
      error "Could not verify remaining files below $prefix/$relative."
      result=1
    fi
  done
  if (( result == 0 )); then
    for relative in bin/brew Library/Homebrew Cellar Caskroom; do
      if exists "$prefix/$relative"; then
        printf '  Still present: %s\n' "$prefix/$relative"
        result=1
      else
        printf '  Not present: %s\n' "$prefix/$relative"
      fi
    done
  fi
  printf '  Remaining entries at the prefix:\n'
  list_directory "$prefix"
  return "$result"
}

inspect_homebrew() {
  local machine shared=no selected=0
  stage "Inspect Homebrew"
  machine="$(/usr/bin/uname -m)"
  printf '  Architecture: %s\n  Inspecting %s and %s (shared).\n' "$machine" "$prefix" "$shared_prefix"
  if shared_homebrew_markers; then
    error "Refusing removal: $shared_prefix is shared and the official uninstaller scans it for broken symlinks."
    shared=yes
  else
    printf '  No Homebrew markers found at %s.\n' "$shared_prefix"
  fi
  if [[ "$shared" == no ]] && ! exists "$prefix"; then
    printf '%s\n' '  No Homebrew installation found; skipping Homebrew.'
    return 0
  fi
  if verify_prefix; then
    printf '  Found Homebrew launcher and repository inside %s.\n' "$prefix"
    [[ "$shared" == yes ]] || selected=1
  fi
  if [[ "$machine" != arm64 ]]; then
    error "Removal is limited to the standard Apple Silicon installation from a native arm64 terminal."
    selected=0
  fi
  if (( selected )) && ! check_brew_links; then
    error "The upstream cleanup may remove unknown symlinks, or the prefix could not be fully inspected."
    selected=0
  fi
  if (( ! selected )); then
    error "No prefix selected. Leave unverified files in place. For manual review: $official_help"
    return 2
  fi
  printf '  Selected prefix: %s\n' "$prefix"
  report_scope
  brew_ready=yes
}

run_homebrew() {
  local uninstaller status=0 remaining=0 username
  stage "Confirm Homebrew removal"
  if ! confirm 'DELETE HOMEBREW' "This removes ALL Homebrew formulae and casks at $prefix. Homebrew removal is not quarantined."; then
    printf 'Cancelled. The official uninstaller was not run.\n'
    return 0
  fi

  stage "Download the official Homebrew uninstaller"
  printf '  %s\n' "$official_url"
  if ! uninstaller="$(/usr/bin/env -i PATH="$system_path" /usr/bin/curl -q \
    --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 90 "$official_url")" ||
    [[ "$uninstaller" != '#!/bin/bash'$'\n'* ]] ||
    ! /bin/bash -pn <<<"$uninstaller"; then
    error "Could not fetch a valid shell script from Homebrew. Nothing was removed."
    return 1
  fi
  if ! verify_prefix || shared_homebrew_markers || ! check_brew_links; then
    error "Homebrew paths no longer pass inspection. Nothing was removed."
    return 2
  fi
  if ! username="$(/usr/bin/id -un)"; then
    error "Could not identify the current user and home directory."
    return 2
  fi

  stage "Run the official uninstaller (answer its own prompt to proceed)"
  /usr/bin/env -i PATH="$system_path" HOME="$user_home" USER="$username" \
    /bin/bash -p -c "$uninstaller" Homebrew-uninstall \
    --path="$prefix" --skip-cache-and-logs <&3 3>&- || status=$?
  printf '  Official uninstaller exit code: %s\n' "$status"
  post_check || remaining=$?
  if (( status != 0 )); then
    error "The official uninstaller did not complete successfully."
    return "$status"
  fi
  if (( remaining != 0 )); then
    error "Homebrew paths remain or could not be verified. No further removal attempted."
    return "$remaining"
  fi
  printf '  Homebrew launcher, repository, and package directories are no longer present at %s.\n' "$prefix"
}

main() {
  local mode=apply apply=no dry_run=no legacy=no scope=full
  local brew_ready=no brew_status=0 apply_status=0 review=no
  local user_home state_home data_home fnm_home bun_home pnpm_home state_file saved_ids valid_state
  local -a review_paths=() review_types=() review_stamps=() review_certainty=()
  case "${1:-}" in
    help|-h|--help) usage; return 0 ;;
    suitup) legacy=yes; scope=suitup; shift ;;
    homebrew) legacy=yes; scope=homebrew; shift ;;
  esac
  while (( $# )); do
    case "$1" in
      --apply) apply=yes ;;
      --dry-run) dry_run=yes ;;
      --homebrew)
        legacy=yes
        if [[ "$scope" == suitup ]]; then scope=full; fi
        ;;
      *) usage >&2; return 2 ;;
    esac
    shift
  done
  if [[ "$apply" == yes && "$dry_run" == yes ]]; then
    usage >&2
    return 2
  fi
  # Preserve the read-only default of explicit commands published before full cleanup.
  if [[ "$dry_run" == yes || ( "$legacy" == yes && "$apply" == no ) ]]; then
    mode=preview
  fi
  if [[ "$(/usr/bin/uname -s)" != Darwin ]]; then
    error "This helper supports macOS only."
    return 2
  fi
  if [[ "${HOME:-}" != /* ]] ||
     ! user_home="$(CDPATH='' cd -P -- "$HOME" 2>/dev/null && pwd -P)" ||
     [[ "$user_home" != "${HOME%/}" || "$user_home" == / || ! -O "$user_home" ]]; then
    error "Refusing to use a linked, invalid, or foreign home directory."
    return 2
  fi
  export PATH="$system_path"
  umask 077
  shopt -s nullglob
  stage "Suitup cleanup (mode: $mode, scope: $scope)"
  if [[ "$scope" != homebrew ]]; then
    state_home="${XDG_STATE_HOME:-$user_home/.local/state}"
    data_home="${XDG_DATA_HOME:-$user_home/.local/share}"
    fnm_home="${FNM_DIR:-${data_home%/}/fnm}"
    pnpm_home="${PNPM_HOME:-${data_home%/}/pnpm}"
    bun_home="${BUN_INSTALL:-$user_home/.bun}"
    state_file="${state_home%/}/suitup/state.json"
    data_home="${data_home%/}"
    state_home="${state_home%/}"
    fnm_home="${fnm_home%/}"
    pnpm_home="${pnpm_home%/}"
    bun_home="${bun_home%/}"
    read_selection
    inspect_setup_files
    inspect_suitup_install
    inspect_apps
    inspect_fonts
    inspect_cli_tools
    inspect_plugins
    report_retained
    if [[ "$valid_state" == yes ]]; then
      add_removal owned "$state_file" file 'Suitup setup state; backups stay in place.'
    elif exists "$state_file"; then
      note_path keep "$state_file" 'Could not verify the Suitup state schema.'
    fi
    printf '\n  %s identified paths. [review] items need separate consent because Suitup could have reused them.\n' "${#review_paths[@]}"
  fi
  if [[ "$scope" != suitup ]]; then
    inspect_homebrew || brew_status=$?
  fi
  if [[ "$mode" == preview ]]; then
    stage "Preview complete: no writes; no uninstaller or sudo was run."
    return "$brew_status"
  fi
  open_confirmation_terminal || return $?
  if (( ${#review_paths[@]} == 0 )) && [[ "$brew_ready" == no ]]; then
    exec 3>&-
    stage "No reviewed paths to move."
    return "$brew_status"
  fi
  if (( ${#review_paths[@]} != 0 )); then
    if ! confirm 'CLEAN SUITUP' 'Shut down the listed apps and other Suitup setup sessions first. Reviewed files are moved to a recovery directory.'; then
      printf '%s\n' 'Cancelled. Nothing was moved or uninstalled.'
      return "$brew_status"
    fi
    if [[ " ${review_certainty[*]} " == *' review '* ]]; then
      if confirm 'MOVE MATCHING SOFTWARE' 'Also move the [review] paths? These matching apps, fonts, tools and settings may predate Suitup.'; then
        review=yes
      else
        printf '%s\n' 'Keeping the [review] paths and saved choices.'
      fi
    else
      review=yes
    fi
    apply_reviewed_paths "$review" || apply_status=$?
  fi
  if [[ "$brew_ready" == yes ]]; then
    run_homebrew || brew_status=$?
  fi
  exec 3>&-
  stage "Finished"
  printf '  User path move status: %d; Homebrew status: %d\n' "$apply_status" "$brew_status"
  (( brew_status == 0 )) || return "$brew_status"
  return "$apply_status"
}

main "$@"
