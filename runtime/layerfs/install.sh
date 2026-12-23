#!/usr/bin/env bash
# Build both images in a private Camp cache. Never build inside the upstream checkout.
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
cache=$root/.cache
source_dir=$cache/source
build=$cache/build
commit=$(<"$root/revision")
version=2.0.0
rust=1.85.1
node_version=$(<"$root/../../.node-version")
pnpm_version=12.11.2
[[ $(uname -sm) == 'Linux x86_64' && $(node --version) == "v$node_version" ]] || {
    echo "Building LayerFS requires Linux x86_64 and Node $node_version" >&2
    exit 1
}
pnpm=$(realpath "$root/../project/node_modules/pnpm")
native=$(realpath "$pnpm/../@pnpm/exe.linux-x64")
mkdir -p "$build"
exec 9>"$cache/build.lock"
flock 9
if [[ ! -f "$source_dir/.camp-source" || $(cat "$source_dir/.camp-source") != "$commit" ]]; then
    checkout=${LAYERFS_SOURCE:-"$build/checkout"}
    if [[ -z ${LAYERFS_SOURCE:-} ]]; then
        git init --bare "$checkout"
        git -C "$checkout" fetch --depth=1 https://github.com/Ephemeral-AI-Lab/layerfs.git "$commit"
    fi
    stage=$(mktemp -d "$cache/source.XXXXXXXX")
    git -C "$checkout" archive "$commit" -- . ':!docs/assets' | tar -xf - -C "$stage"
    printf '%s\n' "$commit" > "$stage/.camp-source"
    rm -rf "$source_dir"
    mv "$stage" "$source_dir"
fi

export RUSTUP_HOME=$build/rustup CARGO_HOME=$build/cargo CARGO_TARGET_DIR=$source_dir/target
export LAYERFS_BUILD_COMMIT=$commit LAYERFS_BUILD_DIRTY=false
if ! rustup run "$rust" rustc --version >/dev/null 2>&1; then
    rustup toolchain install "$rust" --profile minimal --no-self-update
fi
cd "$source_dir"
cargo "+$rust" build --locked --release -p layerfs-cli -p layerfs-daemon
bin=$CARGO_TARGET_DIR/release
identity=$("$bin/layerfs" --version --json)
[[ $identity == *"\"version\":\"$version\""* && $identity == *"\"commit\":\"$commit\""* ]] || {
    echo 'LayerFS build identity differs from the pin' >&2
    exit 1
}

context=$(mktemp -d "$build/images.XXXXXXXX")
trap 'rm -rf "$context"' EXIT
cd "$context"
cp "$root"/{Dockerfile,pnpm.sh} "$bin"/{layerfs,layerfs-daemon} "$source_dir/LICENSE" /usr/bin/fusermount3 .
cp /usr/share/doc/fuse3/copyright fuse3-copyright
cp "$(command -v node)" node
mkdir -p pnpm/node_modules/@pnpm
cp -RL "$pnpm"/{bin,dist,native-binary.mjs,package.json,THIRD-PARTY-NOTICES.md} pnpm/
cp -RL "$native" pnpm/node_modules/@pnpm/exe.linux-x64

copy_libraries() {
    local dest=$1
    shift
    mkdir "$dest"
    ldd "$@" | awk '$2 == "=>" && $3 ~ /^\// && $1 !~ /^(libc|libm)\.so/ { print $1, $3 }' |
        while read -r name file; do cp "$file" "$dest/$name"; done
}
copy_libraries storage-libs ./layerfs ./layerfs-daemon
copy_libraries command-libs ./node
for target in storage command; do
    docker build --provenance=false --target "$target" --build-arg "LAYERFS_COMMIT=$commit" \
        --build-arg "NODE_VERSION=$node_version" --build-arg "PNPM_VERSION=$pnpm_version" \
        --iidfile "$build/$target.id" .
done
printf '{"version":"%s","commit":"%s","image":"%s","commandImage":"%s"}\n' \
    "$version" "$commit" "$(cat "$build/storage.id")" "$(cat "$build/command.id")" > "$root/installed.json.tmp"
mv "$root/installed.json.tmp" "$root/installed.json"
