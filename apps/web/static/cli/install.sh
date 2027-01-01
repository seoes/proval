#!/usr/bin/env bash
set -euo pipefail

temp_dir=""
staged_path=""

cleanup() {
    if [ -n "${staged_path:-}" ]; then
        rm -f "$staged_path" 2>/dev/null || true
    fi
    if [ -n "${temp_dir:-}" ]; then
        rm -rf "$temp_dir" 2>/dev/null || true
    fi
}

fail() {
    printf 'proval install: %s\n' "$*" >&2
    exit 1
}

print_help() {
    cat <<'EOF'
Install the Proval CLI.

Usage:
  install.sh [--help] [--dry-run]

Options:
  --help      Show this help text.
  --dry-run   Print the resolved version, asset URL, and install path without installing.

Environment:
  PROVAL_CLI_VERSION    Pin a stable version in X.Y.Z format.
  PROVAL_CLI_BASE_URL   Release base URL. Defaults to GitHub Releases.
  PROVAL_INSTALL_DIR    Directory to install into. Defaults to XDG_BIN_HOME or ~/.local/bin.
  XDG_BIN_HOME          Fallback install directory when PROVAL_INSTALL_DIR is unset.
EOF
}

is_version() {
    local value="$1"
    [[ "$value" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

is_valid_base_url() {
    local url="$1"
    local pattern='^(https://[^/]+|http://127\.0\.0\.1(:[0-9]+)?|http://localhost(:[0-9]+)?)(/.*)?$'
    [[ "$url" =~ $pattern ]]
}

main() {
    local dry_run=0
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --help|-h)
                print_help
                return 0
                ;;
            --dry-run)
                dry_run=1
                ;;
            *)
                fail "unknown option: $1. Run with --help for usage."
                ;;
        esac
        shift
    done

    if ! command -v curl >/dev/null 2>&1; then
        fail "curl is required to download Proval."
    fi

    local base_url="${PROVAL_CLI_BASE_URL:-https://github.com/seoes/proval/releases/download}"
    base_url="${base_url%/}"
    if ! is_valid_base_url "$base_url"; then
        fail "PROVAL_CLI_BASE_URL must use HTTPS (HTTP is allowed only for 127.0.0.1 or localhost)."
    fi

    local os_name
    local arch_name
    os_name="$(uname -s)"
    arch_name="$(uname -m)"
    local target=""
    local translated=""
    local ldd_output=""

    case "$os_name" in
        Linux)
            case "$arch_name" in
                x86_64|amd64)
                    target="linux-x64"
                    ;;
                aarch64|arm64)
                    target="linux-arm64"
                    ;;
                *)
                    fail "unsupported Linux CPU: $arch_name"
                    ;;
            esac
            if command -v ldd >/dev/null 2>&1; then
                # musl ldd exits 1 for --version, so read its output instead of its status.
                ldd_output="$(ldd --version 2>&1 || true)"
                if [[ "$ldd_output" == *musl* ]]; then
                    fail "Linux musl is not supported. Install Proval on a glibc-based Linux system."
                fi
            elif ls /lib/ld-musl-* >/dev/null 2>&1; then
                fail "Linux musl is not supported. Install Proval on a glibc-based Linux system."
            fi
            ;;
        Darwin)
            case "$arch_name" in
                arm64)
                    target="darwin-arm64"
                    ;;
                x86_64)
                    translated="$(sysctl -n sysctl.proc_translated 2>/dev/null || true)"
                    if [ "$translated" = "1" ]; then
                        target="darwin-arm64"
                    else
                        fail "Intel Mac (darwin-x86_64) is not supported. Install Proval on Apple Silicon."
                    fi
                    ;;
                *)
                    fail "unsupported macOS CPU: $arch_name"
                    ;;
            esac
            ;;
        MINGW*|MSYS*|CYGWIN*)
            fail "Windows detected. Install with PowerShell: irm https://proval.app/cli/install.ps1 | iex"
            ;;
        *)
            fail "unsupported operating system: $os_name"
            ;;
    esac

    local version=""
    if [ -n "${PROVAL_CLI_VERSION:-}" ]; then
        if ! is_version "$PROVAL_CLI_VERSION"; then
            fail "PROVAL_CLI_VERSION must be in X.Y.Z format, got $PROVAL_CLI_VERSION"
        fi
        version="$PROVAL_CLI_VERSION"
    else
        local latest_url="${base_url}/cli-latest/latest.txt"
        local attempt=1
        local raw_version=""
        while [ "$attempt" -le 3 ]; do
            if raw_version="$(curl -fsSL --proto-redir '=https' "$latest_url" 2>/dev/null)"; then
                raw_version="${raw_version%$'\r'}"
                if is_version "$raw_version"; then
                    version="$raw_version"
                    break
                fi
            fi
            if [ "$attempt" -lt 3 ]; then
                sleep 2
            fi
            attempt=$((attempt + 1))
        done
        if [ -z "$version" ]; then
            fail "could not read a valid latest version from $latest_url"
        fi
    fi

    local install_dir=""
    if [ -n "${PROVAL_INSTALL_DIR:-}" ]; then
        install_dir="$PROVAL_INSTALL_DIR"
    elif [ -n "${XDG_BIN_HOME:-}" ]; then
        install_dir="$XDG_BIN_HOME"
    elif [ -n "${HOME:-}" ]; then
        install_dir="$HOME/.local/bin"
    else
        fail "HOME is not set. Set PROVAL_INSTALL_DIR to a writable directory."
    fi
    if [ "$install_dir" != "/" ]; then
        install_dir="${install_dir%/}"
    fi

    local install_path="${install_dir}/proval"
    local asset_name="proval-cli-${version}-${target}.tar.gz"
    local release_url="${base_url}/cli-${version}"
    local asset_url="${release_url}/${asset_name}"
    local sums_url="${release_url}/SHA256SUMS"

    if [ "$dry_run" -eq 1 ]; then
        printf 'version: %s\n' "$version"
        printf 'asset: %s\n' "$asset_url"
        printf 'install path: %s\n' "$install_path"
        return 0
    fi

    trap cleanup EXIT

    local tmp_base="${TMPDIR:-/tmp}"
    tmp_base="${tmp_base%/}"
    if [ -z "$tmp_base" ]; then
        tmp_base="/tmp"
    fi
    if ! temp_dir="$(mktemp -d "${tmp_base}/proval-install.XXXXXX")"; then
        fail "could not create a temporary directory."
    fi

    local archive_path="${temp_dir}/${asset_name}"
    local sums_path="${temp_dir}/SHA256SUMS"
    if ! curl -fsSL --proto-redir '=https' "$asset_url" -o "$archive_path"; then
        fail "failed to download $asset_url"
    fi
    if ! curl -fsSL --proto-redir '=https' "$sums_url" -o "$sums_path"; then
        fail "failed to download $sums_url"
    fi

    local expected_hash=""
    local entry_count=0
    local line_hash=""
    local line_file=""
    while read -r line_hash line_file; do
        if [ -z "${line_hash:-}" ]; then
            continue
        fi
        line_file="${line_file%$'\r'}"
        line_file="${line_file#\*}"
        if [ "$line_file" = "$asset_name" ]; then
            entry_count=$((entry_count + 1))
            expected_hash="$line_hash"
        fi
    done < "$sums_path"
    if [ "$entry_count" -eq 0 ]; then
        fail "SHA256SUMS has no entry for $asset_name"
    fi
    if [ "$entry_count" -gt 1 ]; then
        fail "SHA256SUMS has more than one entry for $asset_name"
    fi

    local actual_hash=""
    if command -v sha256sum >/dev/null 2>&1; then
        actual_hash="$(sha256sum "$archive_path")"
    elif command -v shasum >/dev/null 2>&1; then
        actual_hash="$(shasum -a 256 "$archive_path")"
    else
        fail "sha256sum or shasum is required to verify the download."
    fi
    actual_hash="${actual_hash%% *}"
    if [ "$actual_hash" != "$expected_hash" ]; then
        fail "checksum mismatch for $asset_name"
    fi

    local extract_dir="${temp_dir}/extract"
    if ! mkdir -p "$extract_dir"; then
        fail "could not create an extraction directory."
    fi
    if ! tar -xzf "$archive_path" -C "$extract_dir" proval; then
        fail "failed to extract proval from $asset_name"
    fi
    if [ ! -f "${extract_dir}/proval" ]; then
        fail "the archive does not contain proval"
    fi

    if ! mkdir -p "$install_dir" 2>/dev/null; then
        fail "cannot create $install_dir. Set PROVAL_INSTALL_DIR to a writable directory."
    fi
    if [ ! -w "$install_dir" ]; then
        fail "cannot write to $install_dir. Set PROVAL_INSTALL_DIR to a writable directory."
    fi
    if ! staged_path="$(mktemp "${install_dir}/.proval.install.XXXXXX")"; then
        fail "cannot create a temporary file in $install_dir. Set PROVAL_INSTALL_DIR to a writable directory."
    fi
    if ! cp "${extract_dir}/proval" "$staged_path"; then
        fail "could not copy the new binary into $install_dir."
    fi
    if ! chmod 755 "$staged_path"; then
        fail "could not make the new binary executable."
    fi

    local version_output=""
    if ! version_output="$("$staged_path" --version 2>/dev/null)"; then
        fail "the downloaded binary could not be run."
    fi
    if [ "$version_output" != "proval $version" ]; then
        fail "downloaded binary reported '$version_output' but expected 'proval $version'"
    fi

    if ! mv -f "$staged_path" "$install_path"; then
        fail "could not replace $install_path"
    fi
    staged_path=""

    printf 'Installed proval %s to %s\n' "$version" "$install_path"
    case ":${PATH:-}:" in
        *":${install_dir}:"*)
            ;;
        *)
            printf 'Add %s to your PATH:\n' "$install_dir"
            printf "  export PATH=\"%s:\$PATH\"\n" "$install_dir"
            ;;
    esac
}

main "$@"
