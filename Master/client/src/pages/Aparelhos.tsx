import { PanelLayout } from "@/components/PanelLayout";
import { KitchenDevices } from "@/components/kitchen-devices/KitchenDevices";

export default function Aparelhos() {
  return (
    <PanelLayout>
      <h1 className="text-xl font-bold text-ink">Aparelhos da cozinha</h1>
      <p className="mt-1 text-sm text-ink-soft">TVs autorizadas a mostrar a cozinha dos restaurantes do Comandiva.</p>
      <div className="mt-4 rounded-xl border border-border bg-paper-raised p-4"><KitchenDevices /></div>
    </PanelLayout>
  );
}
