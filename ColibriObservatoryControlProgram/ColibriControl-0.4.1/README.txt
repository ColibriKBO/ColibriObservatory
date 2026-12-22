Colibri Control 0.4.1 | GREENBIRD, REDBIRD, BLUEBIRD | attended direct ASCOM monitor

Extract the whole folder locally. Run 1-Inventory-Only.cmd with Windows Python 3.11
including Tk, and Windows Script Host available. No pip, ACP script, network,
or installation required. Never launch driver.js directly. If Windows policy
blocks it, leave that policy in place and report the message.

Inventory only reads registrations and desktop weather filenames. ACP can stay
connected. The report folder opens automatically. Use the new inventory JSON.
No driver is started. Registration does not establish hardware compatibility.
The separate direct monitor saves JSONL in %LOCALAPPDATA%\ColibriControl04.

2-Direct-Monitor.cmd starts the separate monitor. Use Connect only during a staffed maintenance window with independent weather
and equipment protection maintained. Verify the scope physically parked at Park 2
and shutter closed. Do not interrupt observations or shut down needed safety
systems to run this test. If protection depends on ACP, stay at inventory only.
ACP, scheduler, earlier stations and other clients must be out of the way.
Process checks at connection time cannot detect all clients. Prevent restarts.
Verify the listed ProgID corresponds to your actual hardware and the profile
and ports are already correct. Connecting can initialize hardware or open a
driver dialog. Cancel unexpected setup. No setup or motion calls are included.

Select AstroPhysicsV2.Telescope first. Type CONNECT followed by a space and the displayed station name, e.g. CONNECT GREENBIRD and click Connect
selected. Check several updates. Click Stop and wait for Released, then close.
Relaunch for MaxDome.Dome alone. Both may be selected after separate checks.
If a panel is disabled, inspect inventory. If hung, check driver dialogs and
equipment locally. Stop is cooperative and cannot cancel blocked COM calls.
Never treat a timeout, stopped display or missing release as a safe state.

Park 2 estimate uses AtPark, no tracking/slewing and altitude/azimuth within
2 degrees of 0/90. It cannot prove clearance. ? means unavailable. Driver
slaving can differ from ACP following. Weather stays unknown throughout.
The report records raw properties and UTC receipt times. Share the newest
JSONL for each session after reviewing it. Stop after testing to limit log size.
