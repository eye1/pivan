import re

SLUG_ERROR = "slug must be 1–64 lowercase letters or digits separated by optional single hyphens"


def valid_slug(slug):
    return isinstance(slug, str) and 1 <= len(slug) <= 64 and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) is not None
