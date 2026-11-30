SHELL := /bin/bash

.PHONY: build sdk-version-bump sdk-publish

build:
	pnpm install --frozen-lockfile && pnpm build

# Bumps the JS SDK semver — the packages under packages are versioned
# together, so this reads the current version, refuses if they have drifted
# apart, asks whether this is a bugfix, minor, or major bump, and writes the new
# version to every package.json. Their `workspace:*` links need no touching;
# sdk-publish resolves them at publish time. Committing and publishing remain
# deliberate follow-up steps. BUMP=bugfix|minor|major skips the question
# (the release workflow uses this).
SDK_PACKAGES = core client react next nuxt cli
SDK_MANIFESTS = $(foreach p,$(SDK_PACKAGES),packages/$(p)/package.json)
sdk-version-bump:
	@current=$$(perl -ne 'if (/^  "version": "(.*)",$$/) { print $$1; exit }' packages/core/package.json); \
	if [[ ! "$$current" =~ ^[0-9]+\.[0-9]+\.[0-9]+$$ ]]; then \
		echo "could not parse version from packages/core/package.json (got '$$current')"; exit 1; \
	fi; \
	for f in $(SDK_MANIFESTS); do \
		v=$$(perl -ne 'if (/^  "version": "(.*)",$$/) { print $$1; exit }' $$f); \
		if [[ "$$v" != "$$current" ]]; then \
			echo "SDK versions have drifted: $$f is at $$v, core is at $$current — align them by hand first"; exit 1; \
		fi; \
	done; \
	IFS=. read -r major minor patch <<< "$$current"; \
	echo "Current SDK version: $$current"; \
	kind="$(BUMP)"; \
	[[ -n "$$kind" ]] || read -r -p "Bump kind — bugfix, minor, or major? " kind; \
	case "$$kind" in \
		bugfix|b|patch|p) new="$$major.$$minor.$$((patch+1))";; \
		minor|mi|n)       new="$$major.$$((minor+1)).0";; \
		major|ma)         new="$$((major+1)).0.0";; \
		*) echo "unrecognized bump kind '$$kind' (want bugfix, minor, or major)"; exit 1;; \
	esac; \
	export CUR="$$current" NEW="$$new"; \
	for f in $(SDK_MANIFESTS); do \
		perl -pi -e '$$n += s/^  "version": "\Q$$ENV{CUR}\E",$$/  "version": "$$ENV{NEW}",/ unless $$n' $$f; \
	done; \
	for f in $(SDK_MANIFESTS); do \
		grep -q "^  \"version\": \"$$new\",$$" $$f || { echo "failed to write $$new to $$f"; exit 1; }; \
	done; \
	echo "Bumped SDK to $$new in $(SDK_MANIFESTS)"

# Bundles the JS SDK (a pnpm workspace) and publishes every package to
# npm. Goes through pnpm rather than npm so the `workspace:*` links between
# @plenary/core, client, react, next, nuxt and cli become real version ranges on the way
# out; a package whose version is already on the registry is skipped, so the
# target is safe to re-run after a partial publish. Needs an `npm login` (or
# an NPM_TOKEN in ~/.npmrc) first, and a clean tree on main — pnpm refuses
# otherwise. Run sdk-version-bump first.
#   make sdk-publish DRY_RUN=1   # build, test, and show what would ship
sdk-publish:
	@test -n "$(DRY_RUN)" || (pnpm whoami >/dev/null 2>&1) || \
		(echo "not logged in to npm — run 'npm login' (or set NPM_TOKEN in ~/.npmrc) first" && exit 1)
	pnpm install --frozen-lockfile
	pnpm typecheck && pnpm test && pnpm clean && pnpm build
	pnpm -r publish --access public $(if $(DRY_RUN),--dry-run --no-git-checks,)
