# FreshEye mobile experience · 2026-11-30

The round started at `8c1cb59214f7b69074cae27088ae298a6b24cb88`.

| Pull request | Components and behavior |
| --- | --- |
| [#46](https://github.com/yance7/FreshEye/pull/46) | `AppBrandIcon` and the welcome dialog use the existing web assets. The original is archived at `design/brand/fresheye-icon-source.png`. Its SHA-256 is `fbadf2d66a9351cbef6d3b9a7a614107d61263496ef1cbdbc7ebf0bf3c7aab24`. |
| [#47](https://github.com/yance7/FreshEye/pull/47) | `HomeView` owns the selected model. `ModelStatusCard` exposes the choice, readiness and refresh. `useApi` reads the selected model's legacy loaded flag when the health response uses the older format. |
| [#48](https://github.com/yance7/FreshEye/pull/48) | `AppNavbar` uses direct Chinese and English selection. The most recent language choice takes precedence while the English pack loads. |
| [#49](https://github.com/yance7/FreshEye/pull/49) | `useEyeTilt` enables the eye after an explicit gesture and a finite reading. Calibration uses a 2° dead zone, full movement at 18°, and a 14 SVG-unit cap. It resets on display rotation and when tracking resumes after the eye or page becomes visible. |
| [#50](https://github.com/yance7/FreshEye/pull/50) | `HomeView`, `AccessibleDialog` and `AppNavbar` share mobile layout and panel feedback. Tests cover three thumbnails in one row, short landscape dialogs, and history actions around a shortened viewport. |

Device orientation is optional and handled in memory. Upload remains available when the browser denies or cannot provide readings. The public routes, saved history format, prediction API, CSP and Service Worker versioning keep their existing contracts. Device axis and permission behavior follow the [W3C Device Orientation and Motion](https://www.w3.org/TR/orientation-event/) and [Screen Orientation](https://www.w3.org/TR/screen-orientation/) specifications.

Use Node 20, the committed lockfile, `npm ci` and `npm run verify` in `frontend-vue`. The mock browser suite blocks Service Workers, while the PWA suite exercises installation and cache upgrades. Local WebKit checks use a loopback API and a disabled worker. A phone check covers enabling, gently tilting each way, returning to neutral and turning the interaction off. Native camera and keyboard behavior require device checks.

Revert individual PRs as needed. To restore the complete prior baseline, revert the closeout first, then #50, #49, #48, #47, and #46. Preserve the archived brand source before reverting #46.
