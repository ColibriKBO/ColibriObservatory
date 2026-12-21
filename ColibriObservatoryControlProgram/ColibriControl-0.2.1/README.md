# Colibri Control 0.2.1

**Elginfield Observatory · 21 December 2026 · Engineering release for supervised evaluation**

Use one desktop to monitor Greenbird, Redbird and Bluebird, select any combination, operate their shutters independently and review manual pointing requests. Each physical PC remains responsible for its own devices.

**Start with the desktop trial.** This package contains equipment-control code. Physical compatibility has not been established at Elginfield. Continue using the established site procedures and ACP for production observations. No part of this release provides independent automatic weather closure, autonomous parking or collision protection.

### What changed in 0.2.1

The quickest check on a telescope computer is **windows\ColibriProbe-0.2.1.js**. Select it directly inside idle ACP with the equipment already secured. It runs on its own and prints three read-only samples to the ACP console. No Python launcher, connection changes, weather startup or actuator commands are involved. Keep weather protection active. Do not run it in place of a weather script. Copy the console lines and note the PC name and the local ACP Enable Slaving and Weather indicators without changing them.

The normal survey now reads Util.WeatherConnected, Weather.Available and Weather.Safe separately. A missing or invalid safety value is unknown. A true Safe value cannot authorize anything if either prerequisite is absent. Running weatherPlot does not prove ACP is connected. The startup and emergency scripts are independent of this probe.

Version 0.2.0 used the type of Dome.Slave as its CanSlave flag. **Equipment → Inspect survey** now identifies that limitation in old ACP reports. The new survey shows the individual getters and distinguishes errors, missing members, false and numeric responses. Dome.slave and Dome.Slaved are diagnostic alternatives only. They never substitute for the verified control interface. An ACP checkbox alone cannot authorize the bridge to move hardware. CanSetAzimuth is a separate capability. AtHome and AtPark are position observations. Both can be false at an intermediate azimuth even with a working encoder. No reference is assumed from azimuth alone. A failed survey is never a reason to move a dome to satisfy a checklist.

Extract this version into a fresh directory. Use matching 0.2.1 station, web console and ACP scripts together. Earlier survey reports remain readable. The launcher names and per-user configuration paths have not changed. The live native adapter rejects recognized simulator identifiers, including ASCOM.Simulator.SafetyMonitor. The ACP weather route and a direct ASCOM SafetyMonitor are separate.

## 1. Try it on your desktop

Extract the entire ZIP. Use a local folder outside your production repository and synced storage. Double-click **Start-Colibri.cmd**. Alternatively run `py -3 console.py demo` from that folder. Python 3.9 or later is required. Use a supported environment such as Python 3.11. The demonstration needs no pip packages. Keep the terminal open. The browser connects only to its own PC at the address printed by the program.

The included **ColibriControl-0.2.1.pyz** is the same desktop console in one file. Run `py -3 .\ColibriControl-0.2.1.pyz` in its folder. It starts the simulator when launched without arguments. There are no local physical device adapters in the PYZ. With the explicit `site` option and private pairing files it can operate authorized remote stations.

### First run in the simulator

1. Check **DESKTOP TRIAL**. Each bird is a separate process, starting in Park 2 with its dome closed. Trial time starts at 04:15 UTC on 21 December 2026 regardless of the PC clock. The small plot shows north up, the slit as an arc, and mount pointing as a dot. It illustrates instrument coordinates only.
2. Press **Only** on Greenbird. Choose **Open shutter**, then **Confirm trial**. Green should change from Closed to Opening to Open. Check the other two cards. Opening leaves the telescope parked.
3. Click **Only** on Redbird and check Bluebird as well. Verify the names above the controls. Choose **Open shutter** and confirm to open those two. Alternatively start from three closed domes, choose **All paired**, then **Open shutter**. Each station checks its own status. A bird already open will refuse another open.
4. Choose **Only** on Bluebird. Select **M42** in Manual pointing. Use **Check target**, then **Slew & center**. Review the destination and step list. Confirm and wait for stable readback and a residual in arcseconds. Green and Red remain parked. For independent targets, change the selection and send separate requests.
5. Choose **All paired**, then **Park & close**. Blue returns to Park 2 and releases slaving. Green and Red already meet the park condition, so their shutters can close first. Verify the parked and closed states separately on every bird. Dome park is a separate command.
6. Try **Practice a fault** on Redbird alone. Apply unsafe weather, then try to open all three. The group review must withhold confirmation. Reset just the selected Redbird simulator. Try a failed park while working on a field. An unconfirmed park must prevent ordinary closure.
7. Check **Equipment** and **Journal**. Save a snapshot or the latest event records. Full per-bird trial logs are under `%LOCALAPPDATA%\ColibriControl02\Trials`. Ctrl+C in the launching terminal ends the demo.

## 2. First visit to each telescope PC

Start with **one PC**. No firewall changes, network pairing, new COM drivers, hardware commands or package install are required for the ACP survey.

1. Extract the folder locally. Run **Check-This-PC.cmd** for a registry and file inventory. This can be your first step when ACP is occupied. It writes a JSON beside the launcher. It neither starts drivers nor establishes device health.
2. For a live readback, use the site's normal supervised configuration with ACP already connected and its script slot idle. Ensure nobody will start a plan. Confirm the telescope is physically in Park 2, the shutter is closed and stationary, and an independent view is available. Leave all established protections working. The survey does not request connections or fix conditions.
3. Start **Survey-This-PC.cmd**. When prompted, select and run **windows\ColibriTelemetry.js** in ACP on that same PC and under the same Windows account. Do not double-click the JS file. The script occupies the ACP slot briefly. It reads status, capability flags and, when possible, a coordinate conversion and predicted side of pier at the current direction. These queries do not slew, sync, connect, change tracking or operate a shutter.
4. Wait for the results and the script to end. Open `%LOCALAPPDATA%\ColibriControl02\Station` in Explorer. The report is named **GREENBIRD-survey-…json**, **REDBIRD-survey-…json** or **BLUEBIRD-survey-…json**. Collect one per station. 
5. On your desktop use **Equipment → Inspect survey** and select up to three reports. They stay in your browser. The list includes any missing capabilities and conflicts. Sharing those survey JSONs for diagnosis is sufficient. **Keep every private pairing folder, .pem and .key file private.**

A missing value or failed query is a finding. Preserve it. A daylight survey can report unsafe weather. A monitor that always returns Safe, an old sensor feed or a frozen board can pass superficial checks. Confirm the site sensor path, loss response and physical limits separately. A good survey does not arm a PC.

## 3. Connect one operator PC to the array

Pick a trusted operator workstation with a route to the telescope PCs on the private observatory LAN. It may be accessed through the site's existing approved remote desktop arrangement. The console itself is local to that workstation. Do not expose it to the internet. A home PC without a private route will only run the simulator.

| Component | Where it runs | Role |
|---|---|---|
| Operator console | One trusted workstation | Local browser, previews, selection, confirmation and individual results |
| GREENBIRD station | GREENBIRD | Green telescope and enclosure only, TCP 49741 |
| REDBIRD station | REDBIRD | Red telescope and enclosure only, TCP 49742 |
| BLUEBIRD station | BLUEBIRD | Blue telescope and enclosure only, TCP 49743 |
| Optional independent receiver | Separate powered computer | Detect a stalled station or PC loss. No actuator authority. See WATCHDOG.md |

### Pair once on the operator PC

1. Use `ipconfig` on each computer to identify the fixed or reserved private **Windows PC** IPv4 address for the connected site LAN. The power boards and mount controllers are separate devices. Use the actual outbound operator address seen by the birds. Keep UTC clocks within five seconds. 
2. On the console PC only, install the certificate-generation dependency in the same interpreter as the launcher. Use `py -3 -m pip install cryptography`. Run **Pair-PCs.cmd**. Enter the operator's LAN address and each station PC address. A blank bird is intentionally excluded. To prepare for all three, enter all three now and start them individually. If the operator PC is itself a telescope PC, use its LAN address as both operator and that station and verify local routing.
3. The wizard creates `%LOCALAPPDATA%\ColibriControl02\Pairing` and refuses to overwrite an existing directory. Keep **Console** and its contents on the operator PC. Transfer each **top-level bird folder** over an approved private channel to the matching PC's `%LOCALAPPDATA%\ColibriControl02\Pairing` under the operating account. For example, GREENBIRD needs `Pairing\GREENBIRD\endpoint.json`, `identity.pem` and `root.pem`. Never use the similarly named subfolder under **Console** for a telescope. Protect all copies as credentials. Do not upload them, commit them or leave them on shared drives.
4. With site IT, limit each station's inbound TCP port to the one operator IP on the trusted network. No router forwarding. Nothing edits firewall rules, registry, login settings, startup or production scripts. The station binds its own paired address. Only the operator address with the corresponding client certificate is accepted. Each bird has an independent issuing authority. Identities expire after 365 days. Plan replacement in advance. For rotation or a lost key, stop the affected endpoints, secure the old folders, provision a new set and replace matching identities at both ends. Do not keep a compromised trust root in service.
5. On one bird run **Monitor-Station.cmd**, then run **windows\ColibriTelemetry.js** inside idle ACP. Leave both open. Repeat on the others. On the operator PC run **Site-Console.cmd**. Expect **SITE**, the correct PC names and **READ ONLY**. There is no simulator fallback. Check each live timestamp, match the physical equipment, and compare azimuth, shutter, tracking, pier and weather to ACP and independent cameras. Use **Check target** as a query.
6. To end monitoring, use Ctrl+C on the station and verify the ACP script has exited. It also stops on idle session timeout. Each launch uses a new local session. Restart the read-only pair if ACP terminates. Keep operational ownership explicit.

The local browser uses a session token and an origin check. Site traffic uses mutually authenticated TLS. Plaintext is confined to random-key simulation processes on loopback. Local accounts, running software and the private Windows profile are trusted. This build has no multiuser role system. Use one accountable operator and one console. Do not share the operator profile.

## 4. Commissioning and supervised operation

**Stop here until the required safeguards are proven.** The next mode can move real equipment. Use staffed maintenance time with a clear view, empty motion envelopes, accessible physical emergency controls, proven weather/closure and limit protection independent of this application, and a tested response to loss of communications, AC power and the Windows PC. Resolve condensation, shutter power, switches, encoders and clearance concerns first. Confirm each mount's reference, configured Park 2, pier behavior and dome geometry. Resolve conflicts between the site's weather emergency response and the ordinary park-before-close sequence. This release never takes over a weather emergency.

Use one of the following paths on each PC, never both. Start with a single bird. Disable competing scheduling, scripts, driver clients and camera activity under the site's normal handoff procedure. Do not disable safety systems. If removing a competing application would lose essential protection, stay read-only.

### A. Existing ACP connection

The bridge keeps ACP in charge of the hardware through its single script slot. **RunColibri and RunOccultation cannot occupy that slot concurrently.** Confirm the connected ACP weather source, telescope, physical dome, calibrated following, disconnected ACP camera, current geometry and lack of competing clients. Exit the read-only station and let its script end. Use the following command from the extracted folder.

```powershell
py -3 .\site_station.py acp --arm --minutes 20
```

Run **windows\ColibriSupervised.js** in ACP only when the local station prompts for it. Review actual readings and local attestations. Type the exact named confirmation on that PC only after physical verification. The site browser cannot arm a station. An earlier unresolved command requires inspection and a separate local reconciliation. At no point is a command replayed. Stop after any unexpected response.

The ACP script uses short-lived, single-use records in the local Windows profile. The read-only JS contains no hardware command branches. Live commands require the supervised JS. Missing or unsupported properties such as CanSetShutter, CanSlewAsync, DestinationSideOfPier or weather availability can block functions on a particular ACP installation. Do not substitute assumed values.

### B. Direct Windows ASCOM connection

This is a separate engineering path for operation without ACP. Activating and connecting a driver can initialize a device even in read-only mode. Use a commissioned installation under supervision. Verify the Python architecture, ASCOM platform version and local COM registrations on each PC. Install `py -3 -m pip install pywin32` only in the station Python environment chosen for direct ASCOM.

Copy **station.example.json** to `%LOCALAPPDATA%\ColibriControl02\station.json` and fill only the verified ProgIDs. The AP V2 candidate is `AstroPhysicsV2.Telescope`. A calibrated hub may instead be the correct telescope and dome pair. Use the exact local registration. The safety driver must be a proven ASCOM SafetyMonitor that fails unsafe on missing, stalled or outdated inputs. The optional focuser is queried only. No relay or focus movement is available. Leave the solver blank unless separately validated.

Use `py -3 .\site_station.py native --survey` for a local profile check. Use `py -3 .\site_station.py native` for paired monitoring. Both require local CONNECT authorization, with ACP and competing controllers disconnected. No site command is accepted in these modes. The corresponding supervised mode is `py -3 .\site_station.py native --arm --minutes 20`. It requires both local connection and arming confirmations. Review the state of driver connections after exit. The software releases its COM references without issuing a shared disconnect command.

Direct ASCOM uses **Slaved**. ACP uses **Dome.Slave**. A raw MaxDome driver may allow shutter travel and rotation without providing telescope following. A verified calibrated slaving hub is required for direct slews in that case. If a non-slaving device reports CanSlave false and does not implement the Slaved getter, leave `confirmedUnslaved` false until physically verified and independently documented by the operator. A true value in that narrow case can identify a standalone unslaved dome. It never grants permission to slew.

## 5. What each control does

| Control | Required state and outcome |
|---|---|
| Open shutter | Park 2 verified, closed and stationary, unslaved, dome referenced, dark, safe weather and no controller conflict. No unpark or tracking. Verify actual opening by camera. |
| Close shutter | Ordinary closure requires confirmed Park 2, stationary, unslaved and fully open. A closed switch alone never certifies the mount. |
| Find home / Rotate dome / Park dome | Independent rotation requires Park 2 with slaving off. Use the site's safe shutter condition and clearances. Azimuth is 0 to less than 360 degrees. Home may establish the reference when available. |
| Slave on / off | Enable following with the shutter open and the telescope parked. Disable only once parked. Following can rotate a dome. |
| Unpark / Tracking | Separate controls are available with the shutter open and slaving verified. Unparking may itself start tracking. Prefer the reviewed slew sequence to avoid lingering near Park 2. |
| Check target | Query geometry, sky separation and destination side without sending a slew. The review still checks the live state. |
| Slew to target | After a separately confirmed opening, review required slaving, unpark, tracking and asynchronous equatorial slew. Watch the entire motion. Completion means matching driver position and settled readings. Confirm real pointing independently. |
| Slew & center | Adds fresh-image solving, checks and bounded corrections if separately enabled. |
| Recenter in place | Start with a solve of the tracked field, no initial nominal slew. Requires proximity within 1° and the same pier side. Corrections can still move the telescope. |
| Abort ordinary motion | Requests cancellation of the named current operation. Attempts AbortSlew only on observed, owned ordinary motion. No guaranteed physical stop. Does not interrupt park or shutter travel or force tracking off. |
| Park mount | Uses the driver's configured Park operation, verifies Park 2 and tracking off. It leaves the shutter open. |
| Park & close | Return to Park 2 if needed, verify, release slaving, close and verify. No automatic dome rotation to park. Check cameras and request dome park separately when appropriate. |

**Coordinates.** Use J2000 RA as `05:35:17.3` or `83.8220833` degrees. Declination accepts signed sexagesimal, including `-00:55:10.7`, or decimal degrees. Altitude/azimuth selects a direction at dispatch and then tracks in equatorial coordinates. This is unsuitable for holding a fixed horizontal pointing. **Load plan** imports field positions from a 0.1 JSON plan. Verify epoch and selection. It never schedules execution. The physical adapters use ASCOM Transform, site sidereal time and the driver's coordinate system. RA is converted to hours at the COM boundary. Unknown coordinate systems and destination sides are rejected.

**Limits chosen for this release.** The site is 43.1933° N, 81.3160° W, 224 m. Science motion has an approximate Sun limit of −18°, elevation window of 10°–85°, Moon separation of at least 16° and a four-minute exclusion on either side of the site's HA +5 minute transition. The extra degree beyond the nominal 15° Moon rule is a planning margin. These limits are engineering choices. They cannot validate a mechanical path, terrain, horizon mask, slit geometry or future tracking. The application does not perform an automatic meridian flip. Park 2 verification requires AtPark true, stationary, tracking off, altitude 0° ±2° and azimuth 90° ±2°. False AtPark after a reconnect stays ambiguous regardless of apparent geometry. Never sync from an unverified reference.

## 6. Failure response and shutdown

- A review requires every selected station to pass. Confirmation expires in about 22 seconds. In site mode type the displayed operation and names exactly. Stations recheck independently. A failure afterwards can leave different outcomes. Some commands may already have taken effect. Never resubmit an uncertain command without independent inspection.
- A command acknowledgment means acceptance. Follow the journal to stable readback. Compare the physical view and switch states. If they disagree, apply the established emergency procedure immediately.
- Alarm conditions, missing weather during exposure, control conflicts or loss of the operator heartbeat can inhibit new observing actions. A lost web connection, a crashed PC, a browser tab sleeping, software timeout or arming expiry does **not** park hardware, close a shutter or stop ongoing tracking. Certain protective requests remain available on an otherwise healthy authorized station. An active park or shutter travel is never automatically reversed. An uncertain or blocking call can outlive the software timeout.
- In ordinary conditions secure the site before the local arm window expires. Watch the instruments while returning to Park 2. Confirm each shutter independently, check stopped rotation and follow existing site shutdown procedures. End the station processes, then the console. Confirm the ACP slot is free and direct drivers have released control before returning to production.
- The per-PC journal is `%LOCALAPPDATA%\ColibriControl02\Station\station.jsonl`. A pending operation or alarm can create `attention.json`. Inspect and retain evidence after a crash. Never delete this file to bypass a hold. A local operator can reconcile only after restoring verified Park 2, closure and the required conditions. An operator acknowledgment cannot establish physical safety by itself.
- **WATCHDOG.md** covers the optional independent heartbeat receiver. A clean pulse establishes only the health checks described there. It cannot move equipment or arm a CP4 safety timer.

## 7. Optional integrations

**Power readback.** Add `--read-relays` to a station invocation after verifying the assigned controller. Enter the local Digest account at the prompt. The optional client reads outlets 1–3 in the established mount, camera, focuser order. It uses the Windows system curl.exe, a GET request and the existing private HTTP endpoint. Digest does not encrypt the response. Limit use to the trusted site network. Missing readback blocks observing when the option is selected. No outlet writes occur.

**Plate solving.** Disabled by default. Use only a separately tested local `astrometry_correction.py` that acquires a new frame itself, has sole camera access, accepts target J2000 RA and Dec in decimal degrees, and prints target-minus-image degree offsets as the final pair. Configure absolute solver paths in station.json for `python`, `script`, working directory `cwd` and a dedicated flat `images` directory. JSON paths can use forward slashes. The previous scripts use a path under Documents/GitHub/ColibriObservatory/ACPScripts/ExtraScripts. Verify the correct working directory and Python environment for each installed revision.

The solver must leave exactly one new or updated .fit, .fits, .fts or .rcd image in that directory. This checks file freshness only. Independently prove that the solver actually uses the intended image and that the signs, frame and units agree. If the deployed script uses nested folders, removes the file or expects another capture mechanism, leave the option off. Once commissioned, `--solver` requires a separate local confirmation. It allows at most five solutions, four bounded corrective moves and a 10″ residual criterion. Lack of improvement, ambiguous zero pairs, stale files and bounds failures halt the sequence. The software requests termination of its own solver process on cancellation. Check any surviving capture or solver children locally.

**Existing tools.** Use **rehearsal\Start-Colibri.cmd** for the earlier offline scheduler, occultation and survey workflows, and historical data checks. **Audit-Run.cmd** checks a finished 2,400-frame run. Use `py -3 integrations.py audit "D:\path\to\run" --expected 240 --bird REDBIRD` for a 240-frame example. Science exposures, timed occultations, autofocus, guiding, model synchronization, power switching and unattended production scheduling remain with the existing stack.

## 8. Reproduce the software checks

From the extracted root run `py -3 -m unittest discover -s tests -v` or **Run-Tests.cmd**. The TLS test requires cryptography and otherwise skips. Optional Node 20+ checks are `node tests/acp.cjs` and `py -3 tests/check_ui.py`. The latter exercises the shipped JavaScript with a DOM fixture, the real loopback HTTP server and three trial processes. Run **Watchdog-Drill.cmd** away from an operational receiver. Rebuild the single-file client using `py -3 build_console.py` with a new output filename.

Tests use simulated devices and mock ACP/COM objects. No operator, browser rendering test or physical equipment at Elginfield was available for field acceptance. Test each PC and review incident handling before any live trial. The project makes no claim of complete ACP compatibility.

### Interface references

[ASCOM dome interface](https://ascom-standards.org/newdocs/dome.html) · [ASCOM telescope interface](https://ascom-standards.org/newdocs/telescope.html) · [ASCOM safety monitor](https://ascom-standards.org/newdocs/safetymonitor.html) · [Astro-Physics park drawings](https://www.astro-physics.info/tech_support/mounts/park-positions-defined.pdf)

