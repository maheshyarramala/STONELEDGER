import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Database, Layers } from 'lucide-react';
import { CURRENT_SCHEMA_VERSION, db } from '@/src/db/database';
import type { ModuleId, NavModuleItem } from '@/src/config/navigation';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';

interface ModuleBlueprintViewProps {
  module: NavModuleItem;
  onNavigate: (id: ModuleId) => void;
}

export function ModuleBlueprintView({ module, onNavigate }: ModuleBlueprintViewProps) {
  const Icon = module.icon;

  const tableStats = useLiveQuery(async () => {
    const entries = await Promise.all(
      module.tables.map(async (tableName) => ({
        tableName,
        count: await db.table(tableName).count(),
      }))
    );
    return entries;
  }, [module.tables]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            {module.groupLabel} · Scheduled for Bundle {module.bundle}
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
              <CardTitle>Scope Included in Bundle {module.bundle}</CardTitle>
            </div>
            <CardDescription>
              This module follows the sequential 7-bundle rollout. Its interactive forms and
              workflows will be delivered next without disrupting existing local data.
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
              <Database className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle>Database Tables Ready</CardTitle>
            </div>
            <CardDescription>
              IndexedDB schema v{CURRENT_SCHEMA_VERSION} tables for this module are already provisioned locally.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {(tableStats ?? []).map((stat) => (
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
