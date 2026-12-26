import React from 'react';
import { ArrowLeft, Cloud, Layers } from 'lucide-react';
import { CURRENT_SCHEMA_VERSION } from '@/src/db/database';
import { fetchCloudStatus } from '@/src/lib/cloudData';
import type { ModuleId, NavModuleItem } from '@/src/config/navigation';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';

interface ModuleBlueprintViewProps {
  module: NavModuleItem;
  onNavigate: (id: ModuleId) => void;
}

export function ModuleBlueprintView({ module, onNavigate }: ModuleBlueprintViewProps) {
  const Icon = module.icon;
  const [tableStats, setTableStats] = React.useState<Array<{ tableName: string; count: number }>>([]);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    fetchCloudStatus()
      .then((status) => {
        if (!active) return;
        setTableStats(
          module.tables.map((tableName) => ({
            tableName,
            count: Number(status.tables[tableName] ?? 0),
          }))
        );
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load cloud collection counts.');
      });
    return () => {
      active = false;
    };
  }, [module.tables]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {module.groupLabel} · Schema v{CURRENT_SCHEMA_VERSION}
          </p>
          <div className="flex items-center gap-2.5">
            <Icon className="h-6 w-6 text-primary shrink-0" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
              {module.label}
            </h1>
          </div>
          <p className="max-w-2xl text-sm text-muted-foreground">{module.summary}</p>
        </div>

        <Button type="button" variant="outline" onClick={() => onNavigate('dashboard')}>
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 items-stretch">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle>Module Overview</CardTitle>
            </div>
            <CardDescription>
              Cloudflare D1 collections backing this module.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3 text-sm text-foreground">
              {module.plannedCapabilities.map((item, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-3 border-b border-border pb-3 last:border-b-0 last:pb-0"
                >
                  <span className="font-mono text-xs font-medium text-primary pt-0.5 tabular-nums">
                    0{idx + 1}.
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle>Cloud Collections</CardTitle>
            </div>
            <CardDescription>
              Live row counts from Cloudflare D1.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {loadError && <p className="text-xs text-rose-700">{loadError}</p>}
            {tableStats.map((stat) => (
              <div
                key={stat.tableName}
                className="flex items-center justify-between border-b border-border pb-2 text-xs last:border-b-0 last:pb-0"
              >
                <span className="font-mono text-foreground">{stat.tableName}</span>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {stat.count} rows
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
