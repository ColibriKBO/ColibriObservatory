// Optional, only while the local station explicitly waits for a link.
// Pass existing references once and return. No loop or equipment writes.
function main(){
    var env=new ActiveXObject("WScript.Shell"), fs=new ActiveXObject("Scripting.FileSystemObject");
    var pc=env.ExpandEnvironmentStrings("%COMPUTERNAME%").toUpperCase();
    var base=env.ExpandEnvironmentStrings("%LOCALAPPDATA%")+"\\ColibriControl05\\Station\\";
    var request=base+"link-request.txt";
    if(!/^(GREENBIRD|REDBIRD|BLUEBIRD)$/.test(pc)||!fs.FileExists(request))
        throw new Error("Choose Link once in the local 0.6 station first.");
    var f=fs.OpenTextFile(request,1,false,0),row;
    try{row=f.ReadLine().split("|");}finally{f.Close();}
    var elapsed=new Date().getTime()/1000-Number(row[2]);
    if(row.length!=3||row[0]!=pc||!/^[0-9a-f]{48}$/.test(row[1])||!(elapsed>=0 && elapsed<90))
        throw new Error("Request expired or wrong station.");
    var file=base+"observe-"+row[1]+".colibri-link";
    if(!fs.FileExists(file))throw new Error("Station is no longer waiting.");
    try{
        var receiver=GetObject(file);
        var ok=receiver.Offer(pc,row[1],Telescope,Dome,Weather,Util);
        receiver=null;
        Console.PrintLine(ok?"Colibri references passed. Check the dashboard for samples.":"Station did not accept the link.");
    }catch(e){Console.PrintLine("Colibri link unavailable (0x"+(e.number>>>0).toString(16)+"). Keep ACP in control.");}
}
