import { createHmac } from "node:crypto";
import { readFileSync, statfsSync } from "node:fs";
import os from "node:os";

const HOST = "fly";
const URL =
  process.env.FLEET_URL?.trim() ||
  "https://lyaxsh-portfolio.lakshunahar.workers.dev/api/fleet/ingest";
const MB = 1024 * 1024;

type CpuCounters = { idle: number; total: number };

function cpuCounters(): CpuCounters {
  const line = readFileSync("/proc/stat", "utf8").split("\n", 1)[0] ?? "";
  const values = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = (values[3] ?? 0) + (values[4] ?? 0);
  return { idle, total: values.reduce((sum, value) => sum + value, 0) };
}

function cpuPercent(before: CpuCounters, after: CpuCounters): number {
  const total = after.total - before.total;
  const idle = after.idle - before.idle;
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}

function sample(cpu: number) {
  const memoryTotal = os.totalmem();
  const memoryUsed = Math.max(0, memoryTotal - os.freemem());
  const fs = statfsSync("/");
  const diskTotal = fs.blocks * fs.bsize;
  const diskUsed = (fs.blocks - fs.bfree) * fs.bsize;

  return {
    boot: Math.floor(Date.now() / 1000 - os.uptime()),
    containers: 0,
    cpu,
    cpus: os.cpus().length || 1,
    disk: [+(diskUsed / MB).toFixed(1), +(diskTotal / MB).toFixed(1)],
    load: os.loadavg(),
    mem: [+(memoryUsed / MB).toFixed(1), +(memoryTotal / MB).toFixed(1)],
    os: (os.type() + " " + os.release()).slice(0, 32),
  };
}

export function startFleetTelemetry(): void {
  const key = process.env.FLEET_KEY?.trim();
  if (!key) {
    console.warn("[fleet] FLEET_KEY is missing; Fly telemetry is disabled");
    return;
  }

  let previousCpu = cpuCounters();
  let busy = false;

  const report = async () => {
    if (busy) return;
    busy = true;
    try {
      const currentCpu = cpuCounters();
      const reading = sample(cpuPercent(previousCpu, currentCpu));
      previousCpu = currentCpu;

      const timestamp = String(Math.floor(Date.now() / 1000));
      const body = JSON.stringify(reading);
      const signature = createHmac("sha256", key)
        .update(timestamp + "." + body, "utf8")
        .digest("hex");
      const response = await fetch(URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-fleet-host": HOST,
          "x-fleet-ts": timestamp,
          "x-fleet-sig": signature,
          "user-agent": "lyaxsh-fly-telemetry/1",
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });

      if (response.ok) {
        console.log("[fleet] telemetry accepted (" + response.status + ")");
      } else {
        console.warn("[fleet] telemetry rejected (HTTP " + response.status + ")");
      }
    } catch (error) {
      const detail = error instanceof Error ? error.name : "UnknownError";
      console.warn("[fleet] telemetry post failed (" + detail + ")");
    } finally {
      busy = false;
    }
  };

  const firstReport = setTimeout(() => void report(), 1_000);
  const configuredSeconds = Number(process.env.FLEET_INTERVAL_SECONDS);
  const intervalMs =
    Number.isFinite(configuredSeconds) && configuredSeconds >= 30
      ? configuredSeconds * 1000
      : 60_000;
  const interval = setInterval(() => void report(), intervalMs);
  firstReport.unref();
  interval.unref();
  console.log("[fleet] Fly telemetry collector started");
}