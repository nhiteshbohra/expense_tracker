using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;

class Launcher {
    static string GetLanIp() {
        try {
            foreach (var ni in System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces()) {
                if (ni.OperationalStatus != System.Net.NetworkInformation.OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == System.Net.NetworkInformation.NetworkInterfaceType.Loopback) continue;
                foreach (var addr in ni.GetIPProperties().UnicastAddresses) {
                    if (addr.Address.AddressFamily == AddressFamily.InterNetwork) {
                        return addr.Address.ToString();
                    }
                }
            }
        } catch {}
        return "127.0.0.1";
    }

    static void Main(string[] args) {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string nodeExe = Path.Combine(baseDir, "runtime", "node.exe");
        string serverJs = Path.Combine(baseDir, "app", "server.js");

        if (!File.Exists(nodeExe) || !File.Exists(serverJs)) {
            Console.Error.WriteLine("Missing runtime\\node.exe or app\\server.js in " + baseDir);
            Console.ReadKey();
            return;
        }

        var psi = new ProcessStartInfo {
            FileName = nodeExe,
            Arguments = "\"" + serverJs + "\"",
            WorkingDirectory = Path.Combine(baseDir, "app"),
            UseShellExecute = false
        };

        var proc = Process.Start(psi);
        Thread.Sleep(1500);
        string ip = GetLanIp();
        string url = "http://" + ip + ":18473";
        try {
            Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
        } catch {}

        if (proc != null) {
            proc.WaitForExit();
        }
    }
}
