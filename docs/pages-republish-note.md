Republish trigger

This commit exists only to re-run the Publish GitHub Pages workflow
(.github/workflows/publish-pages.yml) so the live site serves the
current main build again, after a branch build was pushed to gh-pages
directly and overwrote it. No game code is changed by this commit.
