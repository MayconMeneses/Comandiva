import { TvMessage, TvPairing } from "@/components/kitchen/tv/TvPairing";
import { TvQueue } from "@/components/kitchen/tv/TvQueue";
import { useKitchenDevice } from "@/hooks/useKitchenDevice";
import { useTvScreen } from "@/hooks/useTvScreen";

/** Endereço fixo da TV Box (/cozinha/tv): confere o aparelho antes de pedir qualquer dado ao restaurante. */
export default function KitchenTv() {
  const { enterFullscreen } = useTvScreen();
  const device = useKitchenDevice();
  if (device.phase === "checking") return <TvMessage title={device.unreachable ? "Sem conexão com o servidor" : "Conferindo este aparelho…"}>{device.unreachable && <p className="mt-4 text-2xl">Confira a internet. A tela abre sozinha quando a conexão voltar.</p>}</TvMessage>;
  if (device.phase === "pair") return <TvPairing revoked={device.revoked} onApproved={() => void device.check()} />;
  return <TvQueue deviceName={device.deviceName} unreachable={device.unreachable} onUnauthorized={device.check} enterFullscreen={enterFullscreen} />;
}
