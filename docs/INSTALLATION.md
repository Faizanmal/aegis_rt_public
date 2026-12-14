# Installation

## Host prerequisites

- Windows 10/11 x64 for the included `.cmd` launchers.
- Python 3.11 or later, with `pip` available.
- Node.js 20.19+ or 22.12+ and npm 10+ (the checked environment used Node 26.13.1 / npm 11.20.0).
- Git and OpenSSH client.
- QNX SDP 8.0 installed and licensed for the entrant's use. Do not copy its SDK or license data into this repository.
- A QNX 8.0.0 x86_64 target in VirtualBox, reachable through the SSH alias `qnx-lab`.

## Python and Studio dependencies

From the repository root:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Push-Location studio
npm ci
Pop-Location
```

Python dependencies are pinned in `requirements.txt`; frontend dependencies are locked in `studio/package-lock.json`. Review security advisories before updating pinned versions.

To run the backend API tests, install the optional test-client dependency set with `python -m pip install -r requirements-dev.txt`. It includes the base runtime requirements.

## QNX toolchain and target

Install QNX SDP 8.0 using the official QNX Software Center and obtain any required license through the vendor's current process. Keep the SDK and license files outside the repository. Set `QNX_SDP_HOME` to the installation directory containing `qnxsdp-env.bat`, or load that environment in the terminal before starting the backend.

Configure `qnx-lab` in the user's OpenSSH config with the target host, username and key. Establish and verify the host key out of band before first use. The application uses `BatchMode=yes`, `StrictHostKeyChecking=yes`, and `hmac-sha2-256-etm@openssh.com`; do not weaken these checks to make a failed connection pass.

Check readiness in Studio or call `GET /v1/readiness`. A ready target must report QNX 8.0.x and x86_64. The project does not provision or modify the VM.

## Launch

Run `scripts\start_all.cmd` from Explorer or a terminal. It starts the API and Studio in separate local windows. To start them manually, use two terminals:

```powershell
scripts\start_backend.cmd
```

```powershell
scripts\start_studio.cmd
```

Open `http://127.0.0.1:5173`. API docs are at `http://127.0.0.1:8765/docs` while the backend is running. Both services bind to loopback only.

## Stop

Close the API and Studio windows. Active native jobs have bounded command timeouts and are marked BLOCKED after an API restart if they did not record a terminal result. Do not terminate QNX target processes manually; normal collection cleans its run-specific staging directory.
