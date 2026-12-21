# Independent monitoring and Park 2

## The failure to protect against

After Bluebird's PC restarts, a process on that PC cannot keep checking the mount. A closed shutter does not tell you where the telescope is. Losing packets could mean a reboot, a broken cable, a frozen sender, a stopped monitor, a clock error or a network partition. In the last case, the first controller might still be commanding the mount. A second writer that assumes ownership from a missing packet could cause a collision.

The receiver here latches an alarm. It cannot park hardware or operate the shutter. It remains independent only if its own host, power and alert path survive the fault. It sends no email, SMS or Google notifications. A staffed monitor or a tested external escalation path is essential. The alarm interval is for a diagnostic drill and has no safety certification.

### Native protection is a separate layer

Astro-Physics documents an internal controller timer that APCC refreshes approximately every ten seconds. When that communication stops, a powered controller with an armed timer can perform the selected action. In-place parking and returning to Park 2 are different outcomes. The latter requires motion and valid geometry. With no mount power, no software can drive a physical park.

The 16 December AP log sampled during development identifies driver 5.20.09, GTOCP4 and firmware VCP4-P01-10. The log alone does not identify every installation. The manufacturer lists P02-02 as the historical CP4 minimum for Safety Park to a selected position. The current manual describes configured positions on P02-series controllers. The firmware history also records subsequent timer fixes. Do not interpret a version threshold as approval to install a particular version. Confirm the actual control box, firmware, driver, configured target, power backup and timer state on **each** telescope. No part of this build arms or refreshes the manufacturer’s timer, upgrades firmware or assumes APCC is installed.

[APCC Standard Park tab](https://apastrosoftware.com/help/apcc-standard/park_tab.htm) · [APCC release history](https://www.astro-physics.info/tech_support/software/apcc/apcc-version-history.pdf) · [Control box firmware release notes](https://www.astro-physics.info/tech_support/mounts/cp4-update/cp4-cp5-ver-hist.pdf) · [Park reference drawings](https://www.astro-physics.info/tech_support/mounts/park-positions-defined.pdf)

## Start with a local drill

Run **Watchdog-Drill.cmd** or `python3 watchdog_drill.py` on a test machine. It uses a temporary key and loopback UDP port 48643. Do this away from an active receiver. The expected sequence is WAITING, RECEIVING, ALARM, ALARM after sender restart. A PASS proves only the tested message and alarm behavior. It does not test the observatory LAN, a power cut, independent hardware or delivery to an operator.

## Two-machine monitor

Use a second Windows or Linux computer with stock Python 3.9+ for the receiver. A Pi running a general-purpose OS with Python is suitable for a trial. The existing VirtualHere CloudHub images are not confirmed Python hosts. Do not reimage them or disturb USB service. Use a spare host or a separate test card off the operational array. The following example monitors **Bluebird**. Replace the address placeholders with verified computer LAN addresses. The sender must be the named Windows PC. Do not use mount or relay-board addresses.

1. Work from the extracted source folder. Create a protected key directory outside the project on the receiver. Generate one key per telescope. For example, on Linux use the following commands.

```bash
mkdir -p "$HOME/colibri-keys"
chmod 700 "$HOME/colibri-keys"
python3 guardian.py keygen "$HOME/colibri-keys/blue.key"
```

2. Transfer only that bird’s key through your approved private channel to a user-restricted location on that PC. The Windows example uses the user's LocalAppData directory. Do not share keys in chat, Git, inventory reports or a public folder. Allow UDP for the chosen sender/receiver pair only on the observatory LAN if site rules allow. The program changes no firewall settings. Keep both system clocks synchronized. Packets more than five seconds from receiver UTC are ignored.
3. For a first trial, start the sender on BLUEBIRD in PowerShell. The `host` check means only that the heartbeat process can run. Use a fresh drill key and an unused port pair for a new test.

```powershell
$ReceiverIP = Read-Host "Receiver computer IPv4"
py -3 guardian.py send BLUEBIRD host "$env:LOCALAPPDATA\blue.key" $ReceiverIP
```

4. Start the receiver on the other computer. Enter its own LAN address first and Bluebird's source address second. The receiver expects one peer and one source mode.

```bash
read -r -p "Receiver LAN IPv4 > " receiver
read -r -p "BLUEBIRD computer IPv4 > " pc
python3 guardian.py watch BLUEBIRD host "$HOME/colibri-keys/blue.key" "$receiver" --peer "$pc" --folder watch
```

5. Open a second terminal on the receiver. With a graphical desktop and Tk available, run `python3 watch_panel.py --folder watch --birds BLUEBIRD`. Windows can use `py -3` instead. **Watch-Panel.cmd** expects all three receivers to write to the local `watch` folder. The panel checks file timestamps against real UTC, independent of any simulation clock. It attempts a system bell. Sound may be disabled. A headless receiver writes its status and JSON lines to disk and prints transitions in the terminal.
6. Confirm RECEIVING. Stop only the test sender with Ctrl+C. Expect a latched alarm about 15 seconds after the last valid packet. Restarting the sender must leave the alarm active. Stop the receiver and verify the panel changes to STALE when updates cease. Never reboot an observing PC to test this.
7. Review the incident on the receiver and physically confirm the site state through approved channels. Stop both test processes. To rearm after review, archive the relevant `BLUEBIRD-watch.json` by changing its filename to a unique incident name. Preserve the `*-incidents.jsonl` journal. Restart the sender and receiver. Existing status on receiver startup intentionally causes a review alarm. The operator must ensure the existing receiver is stopped and the old source no longer has authority.

| Sender and receiver mode | What a current packet means | What can still fail |
|---|---|---|
| host | The sender runs on the named PC. | ACP or an individual device can be frozen. |
| acp | Windows tasklist finds ACP.exe. | A process may exist but be unresponsive. |
| console | The standalone controller loop wrote a recent pulse with valid health. | This is simulator process health only. The default data folder is assumed. |
| station | The local 0.2 station published a fresh healthy pulse. | This reports controller health only, never proof of physical safety. |

Use the same mode on both ends. Replace `host` in both commands for another mode. For a nondefault console data directory, add `--console-file "full path to pulse.json"` to the sender. Each sender emits a small authenticated packet every two seconds. The listener uses a monotonic timeout, machine and source checks, HMAC-SHA256, an unpredictable process identifier and increasing sequence numbers. A sender session change, failed health check, stale stream or missing initial packet latches an incident. Packets are signed and contain no credentials or coordinates. They are not encrypted. A key compromise invalidates the monitoring channel.
