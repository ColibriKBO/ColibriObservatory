Extract and run Start-Weather.cmd on a telescope PC with Python 3 and Tk.
Leave ACP and WeatherPlot operating as usual. No connection to either is made.
Reads the last rows of D:\Logs\Weather\weather-current.log, Weather\weather.log
and CloudMonitor\current-cloud.log every five seconds. No writes to those files.
WeatherPlot timestamps use the station's local clock. Other rows use Unix time.
Ages over 120 seconds or more than 5 seconds in the future are diagnostic
warnings chosen for this viewer. Check the refresh clock if the display freezes.
An alert of zero is never permission to observe. This cannot protect equipment.
