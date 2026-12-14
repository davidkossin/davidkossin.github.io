#!/usr/bin/env bash
# The family tree is no longer published from this public repo.
# It is built in the private repo davidkossin/familytree (/workspace/familytree-site) and served
# by the familytree-site Cloudflare Worker behind Cloudflare Access. See /workspace/familytree-site/STATUS.md.
echo "familytree/publish.sh is retired. Use: cd /workspace/familytree-site && ./publish.sh [--sub simmons]" >&2
exit 1
