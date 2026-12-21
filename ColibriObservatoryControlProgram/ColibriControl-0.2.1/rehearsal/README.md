# Included legacy rehearsal 0.1
**Engineering build for Elginfield Observatory · 20 December 2026**

The console works without ACP, admin privileges, a network connection or camera drivers. It runs a numerical rehearsal and imports existing observatory data. The separate watchdog monitors real sender processes. Keep ACP and the site’s existing safety arrangements in service for observations. There is no unattended observing or automatic park capability in this release.


## Five-minute trial on a laptop

1. Extract the source ZIP to a local folder. On Windows, double-click **Start-Colibri.cmd**. A Python 3.11 installation is a good fit. Python 3.9 or later is required. You can also run `python app.py` from the rehearsal directory. No pip installation is needed for these options.
2. Leave the terminal open. A local browser tab opens on 127.0.0.1. If it does not, use the address printed in that terminal. The app chooses an available port. The terminal controls the application lifetime. Closing the tab leaves the simulation running. Ctrl+C in the terminal stops the application.
3. Choose **Start rehearsal**. The repeatable example starts at 03:00 UTC on 21 December 2026, irrespective of the computer's clock. The UI shows three telescopes, the selected field track and a UTC journal. At 30×, the demo enters science after roughly six seconds. Click any bird to inspect it.
4. Open **Recovery**. Select **Bluebird**, **PC restart** and **Inject simulated fault** during science. Bluebird must show unknown mount, tracking and shutter. The other two units can continue. Choose **Stop & secure** for them. An interrupted unit remains unconfirmed. A new simulation requires a reset. No reset changes physical equipment or ACKs a real alarm.
5. After the rehearsal stops, reset it. On **Recovery**, check the simulated clearance box before starting, wait for Science, then inject **Park timeout**. Look for a closed shutter, an unconfirmed mount and no dome rotation. Repeat with clearance unchecked. The shutter command should now be withheld.
6. Under **Data checks**, try `examples/closed-unparked.json` and `examples/paired_camera_host_utc.csv`. The former demonstrates why a shutter switch is insufficient. The latter is synthetic and contains a 16-bit counter wrap plus mixed GPS flags.

### What is usable now

| Capability | Present behavior | Limits |
|---|---|---|
| Night plan | Add, edit, save and load per-bird jobs, including a reserved occultation. Import a ten-column scheduler block. | All execution is simulated. No ACP plan or script interpreter. |
| Recovery | Persistent event journal, single local instance per folder, lockout after interrupted operation, fault drills | Simulated plant state cannot re-establish a physical reference. |
| Independent monitoring | Real signed heartbeats, per-PC alarms, stale report detection, optional visual panel | Contains no autonomous movement commands. Human escalation and a working second computer are needed. |
| Equipment checks | Read-only inventory, historical startup results, AP logs, optional ACP snapshot, RCD and paired timing audits | No inference of live safety from historical files. |
| Full operations | Retain the working production control stack | Live weather interlocks, MaxDome II geometry and motion, ASCOM pointing, model synchronization, autofocus, actual exposures, PHD2, POET, power and remote orchestration remain to be commissioned. |

## Night plan

Use the star's J2000 coordinates for an occultation. Hours use colons, e.g. `11:27:53.6`. A decimal RA is always **degrees**. Signed Dec retains negative zero, e.g. `-00:55:10.7`. All date fields are UTC, including those displayed by the browser in a locale-specific format. Setup begins at the specified time. Science follows initialization and pointing. For a timed event provide lead time for those steps. A missed event is recorded as a hold. A scheduled start is never a precision camera trigger.

The included plans are synthetic. **Open plan** replaces the current queue, including the default example. In `mixed.json` Bluebird yields its survey field to a 30-minute continuous occultation and then resumes survey work. A burst uses minute-sized accounting intervals without inserting periodic calibration gaps. The anti-solar example fixes one opposition field at setup and models 60-second MaxIm exposures. It is limited to one telescope. Timing and simulated residuals illustrate sequencing only.

To use `examples/scheduler.txt`, paste the complete block into **Night plan**, choose the birds on the left, set the final end to 2026-12-21 05:00 UTC, and select **Replace queue from schedule**. Required positions are name, RA degrees, Dec degrees, start JD, altitude, azimuth, HA, airmass, score, star count. Each next start ends the preceding window. Confirm the input centroids are J2000. No assumption about Gaia proper motion can replace your actual epoch conversion. A window ending during setup or before all requested full minutes is marked partial. The journal records skipped work.

The chart and checks use offline solar, lunar, precession and hour-angle approximations for latitude 43.1933° N, longitude 81.3160° W. No refraction, terrain survey, high-precision Earth orientation, mechanical collision model or device-side limit model is available. **Never use this chart to drive a mount.** Rehearsal assumptions include Sun at or below −18°, Moon gap at least 15°, elevation at least 10° (20–85° for opposition), a +5 minute HA transition and a simulated 10″ tolerance. The simulator allows five solve iterations. Some saved scripts allow ten. These settings are not confirmed live configurations.

The standard survey simulates a 25 s Pilot warmup, a single 2,400-frame startup dark with release at 15 s, 50 bias frames, first-field focus, 10 darks initially and after every 15 full science runs while work remains, and in-place solving after 30 minutes. Routine camera budgeting assumes 12,583,296 bytes per 2×2 HDR RCD and 2,400 frames at 25 ms per minute. A full run consumes about 30.2 decimal GB per camera. Each simulated PC begins with 8 TiB free and a 2 TiB reserve. The budget is recalculated per job. Only complete simulated blocks count. Space for temporary files, retries, filesystem overhead and partial captures needs separate measurement. No actual RCDs are created. The camera test and its data size are separate from the displayed job estimate.

## Reading existing files

| Source | How to collect it | What it establishes |
|---|---|---|
| Local PC inventory | Run **Check-This-PC.cmd** from the parent directory on each named Windows telescope PC. Drop the resulting JSON into Data checks. | Presence of known program paths, disk space, model file and standard ASCOM registry entries. No COM driver is instantiated. Custom paths will need review. |
| Startup v2.5 | Open a saved `D:\Logs\ColibriStartup\ACP-Startup_*.checklist.json` | Recorded checklist states only. The importer discards narrative details, log paths and credentials. |
| AP V2 driver log | Drop a completed `AP_ASCOM_*.log` containing the header and firmware response. | Reported driver and firmware from that file. Does not establish that the timer is armed. No machine is inferred from a filename. |
| ACP snapshot | Only with an idle ACP script slot, manually select the legacy snapshot in an idle ACP session inside ACP. Do not install as a startup script. Open the resulting Documents JSON. | A sequential snapshot of exposed values. Exceptions become unknown. No connect, disconnect, sync, power or movement request. It cannot certify ongoing safety. |
| RCD directory | On a telescope PC, run **Audit-Run.cmd** and choose one completed run with RCDs directly inside it. For a 240-frame run use `py -3 integrations.py audit "D:\path\to\run" --expected 240 --bird REDBIRD`. | Count, size, header prefix, seven-digit numbering, UTC syntax, 16-bit counter continuity and available paired CSV. Applies to the specific saved HDR format. Identically sized pixel corruption, absolute UTC accuracy and file-to-CSV identity are outside this check. |
| Paired UTC | Drop one `paired_camera_host_utc.csv` into Data checks. | Camera cadence, lock and error flags, date discrepancy and reported camera-minus-host statistics. Receipt time includes exposure and transfer latency. No claim of millisecond synchronization. |
| Watchdog report | Select a completed `*-watch.json` file. Use the separate Watch Panel for current readings. | A historical monitor observation, independent of simulator state. |

The console binds only to the local loopback address. Plan and rehearsal data persist under `%LOCALAPPDATA%\ColibriControl` or `~/ColibriControl`. Imported diagnostic text is processed in memory. The application has no remote command route, hosted services, controller passwords, checklist tokens or outbound telemetry. Do not expose the console via port forwarding. The separate watchdog sends signed small health packets only when its sender is explicitly started.

