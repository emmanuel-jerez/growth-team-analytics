import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import type { ViewLevelTabsProps } from "./ViewLevelTabs.types";

export function ViewLevelTabs({ level, onChange }: ViewLevelTabsProps) {
  return (
    <Tabs value={level} onValueChange={onChange}>
      <TabsList variant="line" className="mb-4">
        <TabsTrigger value="summary" className="cursor-pointer">
          Summary
        </TabsTrigger>
        <TabsTrigger value="adgroups" className="cursor-pointer">
          Ad groups
        </TabsTrigger>
        <TabsTrigger value="products" className="cursor-pointer">
          Products
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
