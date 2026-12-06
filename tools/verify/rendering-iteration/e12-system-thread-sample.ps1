param(
    [Parameter(Mandatory = $true)][string]$ProcessIds,
    [Parameter(Mandatory = $true)][string]$OutputPath,
    [Parameter(Mandatory = $true)][string]$StopPath
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Threading;

public static class E12ThreadSampler {
    public static void Run(int[] ids, string output, string stop) {
        using (var writer = new StreamWriter(new FileStream(output, FileMode.CreateNew, FileAccess.Write, FileShare.Read))) {
            writer.WriteLine("qpc_us,utc_ms,pid,tid,state,wait_reason,cpu_ms");
            var capture = Stopwatch.StartNew();
            while (!File.Exists(stop) && capture.Elapsed.TotalSeconds < 55) {
                foreach (var pid in ids) {
                    var stamp = 1e6 * Stopwatch.GetTimestamp() / Stopwatch.Frequency;
                    var utc = (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000.0;
                    try {
                        using (var process = Process.GetProcessById(pid)) {
                            foreach (ProcessThread thread in process.Threads) {
                                using (thread) {
                                    try {
                                        var state = thread.ThreadState;
                                        var reason = state == System.Diagnostics.ThreadState.Wait ? thread.WaitReason.ToString() : "";
                                        writer.WriteLine(string.Format(CultureInfo.InvariantCulture,
                                            "{0:F3},{1:F3},{2},{3},{4},{5},{6:F3}", stamp, utc, pid, thread.Id,
                                            state, reason, thread.TotalProcessorTime.TotalMilliseconds));
                                    } catch (InvalidOperationException) { }
                                    catch (System.ComponentModel.Win32Exception) { }
                                }
                            }
                        }
                    } catch (ArgumentException) { }
                }
                Thread.Sleep(5);
            }
        }
    }
}
'@
[E12ThreadSampler]::Run([int[]]($ProcessIds.Split(',')), $OutputPath, $StopPath)
