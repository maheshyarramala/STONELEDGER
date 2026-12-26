import React from 'react';
import { Truck } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { TripsPanel } from './TripsPanel';
import { LorryHirePanel } from './LorryHirePanel';
import { WeighbridgePanel } from './WeighbridgePanel';
import { DriversPanel, TransportersPanel, VehiclesPanel } from './FleetPanels';

export function TransportView() {
  const [tab, setTab] = React.useState('trips');

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">
          Logistics &amp; Compliance · Fleet, Freight &amp; Weighbridge
        </p>
        <div className="flex items-center gap-2">
          <Truck className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Lorry &amp; Transport
          </h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Manage trips, hired lorries, weighbridge slips, transporters, vehicles, and drivers.
          Transport expenses remain separate from goods GST and sync cleanly with order margins.
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="trips">Trips</TabsTrigger>
          <TabsTrigger value="lorry-hire">Lorry Hire / Freight</TabsTrigger>
          <TabsTrigger value="weighbridge">Weighbridge</TabsTrigger>
          <TabsTrigger value="transporters">Transporters</TabsTrigger>
          <TabsTrigger value="vehicles">Vehicles</TabsTrigger>
          <TabsTrigger value="drivers">Drivers</TabsTrigger>
        </TabsList>

        <TabsContent value="trips">
          <TripsPanel />
        </TabsContent>
        <TabsContent value="lorry-hire">
          <LorryHirePanel />
        </TabsContent>
        <TabsContent value="weighbridge">
          <WeighbridgePanel />
        </TabsContent>
        <TabsContent value="transporters">
          <TransportersPanel />
        </TabsContent>
        <TabsContent value="vehicles">
          <VehiclesPanel />
        </TabsContent>
        <TabsContent value="drivers">
          <DriversPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
