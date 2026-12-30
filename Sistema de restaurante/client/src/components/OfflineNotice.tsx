import { WifiOff } from "lucide-react";

export default function OfflineNotice() {
  return <div role="alert" className="grid min-h-screen place-items-center bg-background px-6 text-center"><div><WifiOff className="mx-auto h-9 w-9 text-primary" /><h1 className="mt-4 font-display text-3xl font-bold">Você está sem internet.</h1><p className="mx-auto mt-3 max-w-sm text-muted-foreground">Confira sua conexão. O cardápio abre sozinho assim que ela voltar.</p></div></div>;
}
