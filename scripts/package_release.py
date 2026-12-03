"""Build the offline extension ZIP from the checked-in code and pinned assets."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import tarfile
import tempfile
from urllib.request import urlopen
import zipfile


ROOT = Path(__file__).resolve().parents[1]
ZIP_ROOT = "Kokoro-Novel-Reader"


def sha256(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify(path, asset):
    if path.stat().st_size != asset["size"] or sha256(path) != asset["sha256"]:
        raise ValueError(f"Checksum or size mismatch for {path.name}")


def download(url, destination):
    with urlopen(url, timeout=60) as response, destination.open("wb") as file:
        shutil.copyfileobj(response, file)


def asset_destination(bundle, asset):
    relative = PurePosixPath(asset["path"])
    if relative.is_absolute() or ".." in relative.parts or "\\" in asset["path"] or ":" in asset["path"]:
        raise ValueError(f"Invalid asset path: {relative}")
    return bundle.joinpath(*relative.parts)


def install_assets(bundle, scratch, lock, assets_from):
    runtime = lock["runtime"]
    if assets_from:
        for asset in lock["models"] + runtime["files"]:
            destination = asset_destination(bundle, asset)
            source = asset_destination(assets_from, asset)
            verify(source, asset)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
        return

    for asset in lock["models"]:
        destination = asset_destination(bundle, asset)
        destination.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {asset['path']}", flush=True)
        download(asset["url"], destination)
        verify(destination, asset)

    runtime_tar = scratch / "onnxruntime-web.tgz"
    print("Downloading the pinned ONNX Runtime Web archive", flush=True)
    download(runtime["url"], runtime_tar)
    verify(runtime_tar, runtime)
    with tarfile.open(runtime_tar, mode="r:gz") as archive:
        for asset in runtime["files"]:
            destination = asset_destination(bundle, asset)
            destination.parent.mkdir(parents=True, exist_ok=True)
            member = archive.getmember(asset["member"])
            if not member.isfile() or member.size != asset["size"]:
                raise ValueError(f"Invalid archive entry: {member.name}")
            with archive.extractfile(member) as source, destination.open("wb") as output:
                shutil.copyfileobj(source, output)
            verify(destination, asset)


def pack(bundle, destination):
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(bundle.rglob("*")):
            if not path.is_file():
                continue
            name = f"{ZIP_ROOT}/{path.relative_to(bundle).as_posix()}"
            info = zipfile.ZipInfo(name, (2024, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            info.file_size = path.stat().st_size
            with path.open("rb") as source, archive.open(info, "w") as output:
                shutil.copyfileobj(source, output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets-from", type=Path, help="Use matching assets from an existing offline installation")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist", help="Directory for the ZIP and SHA256SUMS.txt")
    args = parser.parse_args()
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)

    source = ROOT / "extension"
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    lock = json.loads((ROOT / "assets.lock.json").read_text(encoding="utf-8"))
    filename = f"kokoro-novel-reader-v{manifest['version']}.zip"

    with tempfile.TemporaryDirectory(prefix=".package-", dir=output) as temporary:
        scratch = Path(temporary)
        bundle = scratch / ZIP_ROOT
        shutil.copytree(source, bundle)
        notice = (ROOT / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8").replace("](extension/", "](")
        (bundle / "THIRD_PARTY_NOTICES.md").write_text(notice, encoding="utf-8", newline="\n")
        install_assets(bundle, scratch, lock, args.assets_from)
        staged_zip = scratch / filename
        print("Packaging the offline extension", flush=True)
        pack(bundle, staged_zip)
        checksum = scratch / "SHA256SUMS.txt"
        checksum.write_text(f"{sha256(staged_zip)}  {filename}\n", encoding="utf-8", newline="\n")
        staged_zip.replace(output / filename)
        checksum.replace(output / checksum.name)

    print(f"Created {filename} and SHA256SUMS.txt")


if __name__ == "__main__":
    main()
