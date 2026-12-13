# ============================================================================
# Startup timing and performance report
# ============================================================================

zmodload zsh/datetime 2>/dev/null

if (( ! ${+EPOCHREALTIME} )); then
  # zsh/datetime unavailable; define no-op stubs so _stage/_zsh_report calls still succeed
  _stage() { :; }
  _zsh_report() { :; }
  return
fi

# SECONDS retains subsecond precision internally. Read it once on first load;
# re-sourcing .zshrc must never include time spent at the previous prompt.
if [[ -n ${_suitup_reload_start:-} ]]; then
  typeset -gF 6 _zsh_start_time=$_suitup_reload_start
elif (( ${+_zsh_start_time} )); then
  _zsh_start_time=$EPOCHREALTIME
elif [[ ${(t)SECONDS} == integer* ]]; then
  typeset -gF SECONDS
  typeset -gF 6 _zsh_start_time=$(( EPOCHREALTIME - SECONDS ))
  typeset -gi 10 SECONDS
else
  typeset -gF 6 _zsh_start_time=$(( EPOCHREALTIME - SECONDS ))
fi

typeset -gF 6 _zsh_stage_started_at=$_zsh_start_time
typeset -g _zsh_current_stage=bootstrap
typeset -ga _zsh_stage_names=() _zsh_stage_durations=()

_stage() {
  local -F 6 now=$EPOCHREALTIME
  _zsh_stage_names+=("$_zsh_current_stage")
  _zsh_stage_durations+=("$(( (now - _zsh_stage_started_at) * 1000.0 ))")
  _zsh_stage_started_at=$now
  _zsh_current_stage=$1
}

_suitup_report_ready() {
  [[ $_zsh_current_stage == ready ]] || return 0
  _stage ''
  if zle; then
    add-zle-hook-widget -d line-init _suitup_report_ready
  fi
  local -F 6 total=$(( (_zsh_stage_started_at - _zsh_start_time) * 1000.0 ))
  (( total >= ${SUITUP_STARTUP_REPORT_THRESHOLD_MS:-100} )) || return 0

  local -i i slowest=1
  for (( i=2; i <= $#_zsh_stage_names; ++i )); do
    (( _zsh_stage_durations[i] > _zsh_stage_durations[slowest] )) && slowest=$i
  done
  local name=$_zsh_stage_names[slowest] ms peak report cache_label=''
  case ${_zsh_completion_cache_mode:-} in
    cache-hit) cache_label=' · cache hit' ;;
    refresh)   cache_label=' · cache refresh' ;;
  esac
  printf -v ms '%.0fms' "$total"
  printf -v peak '%.0fms' "$_zsh_stage_durations[slowest]"
  local title=zsh gray='' reset=''
  if [[ -t 1 && -o promptpercent && $TERM != dumb && -z ${NO_COLOR:-} ]]; then
    title='%F{blue}zsh%f'
    ms="%B%F{yellow}${ms}%f%b"
    name="%F{yellow}${name}%f"
    gray='%F{8}'
    reset='%f'
  fi
  report="$title $ms ${gray}(total) · $reset$name $peak ${gray}(slowest)$cache_label$reset"
  if zle; then
    # ZLE has already drawn the prompt. Redraw just this one with a line above it.
    local PROMPT=$report$'\n'$PROMPT
    zle .reset-prompt
  else
    print -P -- "$report"
  fi
  return 0
}

_zsh_report() {
  _stage ready
  if [[ ${SUITUP_SHOW_COMPLETION_CACHE_HINT:-0} == 1 && ${_zsh_completion_cache_mode:-} == cache-hit && -n ${_zsh_compdump_file:-} ]]; then
    printf 'completion cache hit; remove %s to rebuild\n' "$_zsh_compdump_file"
  fi
  # Include history and precmd hooks. Shells without a line editor stop here.
  if [[ -o zle && -z ${ZSH_EXECUTION_STRING:-} ]]; then
    autoload -Uz add-zle-hook-widget
    add-zle-hook-widget line-init _suitup_report_ready && return 0
  fi
  _suitup_report_ready
}
