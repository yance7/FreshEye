# FreshEye optimization asset audit

This round starts at 47127a699b02ff82ea6268cea81dfcbdade2ebb3. The audit covers the files changed by the round and their direct runtime references.

| Removed item | Former use | Current reference |
| --- | --- | --- |
| public/favicon.svg | Browser favicon | assets/fresheye-icon-32.png in the six public entries |
| public/assets/icon-180.png | Apple touch icon | assets/fresheye-icon-180.png |
| public/assets/icon-192.png and icon-512.png | Installable app icons | assets/fresheye-icon-192.png and fresheye-icon-512.png, plus distinct maskable sizes |
| Upload disclosure details and their translations | Expandable upload data-handling text | The short notice in the upload section |
| Standalone TRAE workflow section, styles and translations | About collaboration description | The existing project journey and footer attribution |
| Result provenance disclosure and duplicate result panel styles | Inline result metadata and old detail layout | Inference Details and the report export |

The current runtime routes, manifest and build-generated Service Worker reference the official same-origin icons. The previous Service Worker fixture retains the retired favicon URL to test cache migration. The About regression test checks that the removed section is absent.

The file diff contains the eight product artwork sizes and no captured screenshots, session recordings, exported reports or build output. Public fish-eye samples and evaluation inputs retain their original references. The home entry uses its existing Content Security Policy. The release checks collect the actual policy and asset availability for each public entry.

## Deployment evidence

The Pages workflow runs the production build and Chromium acceptance tests. Its final merge SHA and the live version.json SHA are compared before production smoke testing. The release evidence records the live Space revision separately and checks the compatibility path with the deployed health and inference responses.
