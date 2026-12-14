# Third-Party Notices

AEGIS RT does not vendor its Python or JavaScript package dependencies. Install-time package managers fetch them according to requirements.txt and studio/package-lock.json. Each upstream package remains under its own license; review the installed package metadata and license before redistributing a modified/vendor bundle.

## Direct Python runtime requirements

| Package | Pinned version | Declared license |
|---|---:|---|
| fastapi | 0.165.0 | MIT |
| jsonschema | 4.26.0 | MIT |
| pydantic | 2.14.4 | MIT |
| uvicorn | 0.54.0 | BSD-3-Clause |

Important transitive packages observed in the verified environment: Starlette 1.10.0 (BSD-3-Clause), AnyIO 4.16.0 (MIT), Click 8.5.1 (BSD-3-Clause), h11 0.16.0 (MIT), idna 3.20 (BSD-3-Clause), sniffio 1.3.1 (MIT OR Apache-2.0), typing_extensions 4.16.0 (PSF-2.0), annotated-types 0.8.0 (MIT), and pydantic-core 2.50.5 (MIT).

The optional test dependency file pins httpx2 2.16.2 (BSD-3-Clause), required by the installed Starlette TestClient used by the API regression tests.

## Direct JavaScript packages

Runtime dependencies in studio/package.json: @tanstack/react-query 5.108.7 (MIT), @xyflow/react 13.1.0 (MIT), lucide-react 1.91.0 (ISC), react 19.3.1 (MIT), and react-dom 19.3.1 (MIT).

Development/testing dependencies include @playwright/test 1.66.0 (Apache-2.0), @testing-library/jest-dom 8.0.0 (MIT), @testing-library/react 16.3.3 (MIT), @testing-library/user-event 14.6.15 (MIT), @types/react 19.3.3 (MIT), @types/react-dom 19.3.0 (MIT), @vitejs/plugin-react 6.3.1 (MIT), jsdom 31.3.0 (MIT), TypeScript 7.0.2 (Apache-2.0), Vite 8.4.3 (MIT), and Vitest 5.1.2 (MIT).

The package manager lockfile fixes exact dependency resolution. This table lists direct dependencies and selected runtime transitives, not a substitute for the full license texts shipped with each installed package or a complete transitive legal review.

## QNX and other materials

QNX software is not included. QNX license terms apply separately to any local SDK use. Historical generated executables and old evidence ZIPs are excluded from the public package. The MIT license applies only to AEGIS RT project files.
