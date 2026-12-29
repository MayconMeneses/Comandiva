import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import { useLocation } from "wouter";
import { CURRENT_TERMS_VERSION } from "@shared/legal";
import { formatIsoDateBr } from "@shared/clientRoutes";
import { trpc } from "@/lib/trpc";
import { applyColorTheme } from "@/lib/applyColorTheme";
import { isMarcaBackground, MARCA_GRADIENT } from "@shared/colorThemes";

export default function TermsOfUse() {
  const [, setLocation] = useLocation();
  const settings = trpc.catalog.settings.useQuery();
  // O responsável pelos pedidos e pelos dados é o RESTAURANTE (nome, endereço e telefone vêm das configurações dele).
  const store = settings.data?.storeName?.trim() || "o restaurante";
  const marca = isMarcaBackground(settings.data?.customBackgroundColor);
  useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
  return (
    <div className="min-h-screen bg-background" style={marca ? { background: MARCA_GRADIENT } : undefined}>
      <header className="border-b bg-[#fffdf8] text-[#231d18]">
        <div className="page-shell flex h-16 items-center justify-between">
          <button onClick={() => setLocation("/")} className="flex items-center gap-2 text-sm font-semibold"><ArrowLeft className="h-4 w-4" />Voltar ao cardápio</button>
          <span className="font-display text-xl font-bold">{settings.data?.storeName}</span>
          <span className="w-32" />
        </div>
      </header>
      <main className="page-shell max-w-3xl py-10">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Documento legal</p>
        <h1 className="mt-2 font-display text-4xl font-bold">Termos de Uso</h1>
        <p className="mt-2 text-sm text-muted-foreground">Última atualização: {formatIsoDateBr(CURRENT_TERMS_VERSION)}</p>

        <div className={`prose prose-sm mt-8 max-w-none space-y-6 ${marca ? "text-[#e4e9f5]" : "text-[#3a2f25]"}`}>
          <section>
            <h2 className="font-display text-xl font-bold">1. Quem vende e o que é este site</h2>
            <p>Este é o site de pedidos de <strong>{store}</strong>{settings.data?.address ? `, em ${settings.data.address}` : ""}. Ao fazer um pedido, você compra diretamente do restaurante e concorda com estes Termos de Uso. O uso dos seus dados está explicado na Política de Privacidade.</p>
            <p>O <strong>Comandiva</strong> é apenas o sistema usado pelo restaurante. O fornecedor do sistema não vende, não prepara e não entrega os produtos, e não recebe o valor do seu pedido.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">2. Pedidos e pagamento</h2>
            <p>Os preços exibidos no cardápio já incluem os valores dos itens; a taxa de entrega, quando aplicável, é somada no checkout antes da confirmação. O restaurante aceita as formas de pagamento indicadas na tela de finalização do pedido (Pix, dinheiro, cartão na entrega e, quando disponível, cartão online). Ao escolher pagamento com cartão online, você será redirecionado para a página segura da processadora de pagamento — nem o restaurante nem o sistema Comandiva têm acesso ao número do seu cartão.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">3. Cancelamento e direito de arrependimento</h2>
            <p>Por se tratar de gêneros alimentícios preparados sob encomenda e de natureza perecível, o pedido não pode ser cancelado após o início do preparo. Caso identifique um problema com o pedido recebido (item incorreto, ausente ou fora do padrão de qualidade), entre em contato imediatamente pelo WhatsApp do restaurante para resolver. Nada nestes termos reduz os direitos que o Código de Defesa do Consumidor (Lei nº 8.078/1990) garante a você.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">4. Prazos de entrega</h2>
            <p>Os prazos estimados exibidos no site são referenciais e podem variar conforme volume de pedidos, condições de trânsito e clima. Fazemos o possível para cumpri-los, mas eles não constituem garantia de horário exato.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">5. Responsabilidades</h2>
            <p>É responsabilidade do cliente informar corretamente o endereço de entrega e um telefone de contato válido. O restaurante responde pelos produtos, preços, preparo, entrega e atendimento, e não responde por atraso ou falta de entrega causados por informação incorreta no pedido. Ligue ou escreva ao restaurante para qualquer assunto do pedido.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">6. Alterações</h2>
            <p>Estes termos podem ser atualizados a qualquer momento para refletir mudanças legais ou operacionais. A versão vigente é sempre a publicada nesta página.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">7. Contato</h2>
            <p>Dúvidas sobre estes termos podem ser enviadas pelo WhatsApp do restaurante, disponível na página inicial do site.</p>
          </section>

          <p className="text-xs text-muted-foreground">Versão destes termos: {CURRENT_TERMS_VERSION}</p>
        </div>
      </main>
    </div>
  );
}
