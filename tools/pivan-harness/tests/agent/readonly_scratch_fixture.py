import pytest

from harness_kit import write_raw


@pytest.fixture
def readonly_bundle():
    directories = []

    def create(parent):
        bundle = parent / "readonly-bundle"
        package = bundle / "node_modules/jws"
        license = write_raw(package / "LICENSE", "owned copied package fixture\n")
        license.chmod(0o444)
        for path in (package, package.parent, bundle):
            path.chmod(0o555)
            directories.append(path)
        return package, license

    yield create
    for path in reversed(directories):
        if path.exists():
            path.chmod(0o755)
