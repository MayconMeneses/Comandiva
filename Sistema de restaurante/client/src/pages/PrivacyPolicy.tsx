import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import { useLocation } from "wouter";
import { CURRENT_TERMS_VERSION, DATA_RETENTION_YEARS } from "@shared/legal";
import { formatIsoDateBr } from "@shared/clientRoutes";
import { trpc } from "@/lib/trpc";
import { applyColorTheme } from "@/lib/applyColorTheme";
import { isMarcaBackground, MARCA_GRADIENT } from "@shared/colorThemes";
import { whatsAppHref } from "@/components/WhatsAppButton";

export default function PrivacyPolicy() {
  const [, setLocation] = useLocation();
  const settings = trpc.catalog.settings.useQuery();
  // O responsável pelos pedidos e pelos dados é o RESTAURANTE (nome, endereço e telefone vêm das configurações dele).
  const store = settings.data?.storeName?.trim() || "o restaurante";
  const marca = isMarcaBackground(settings.data?.customBackgroundColor);
  useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
  const dataRequestHref = whatsAppHref(settings.data?.phone, "Olá! Quero solicitar acesso, correção ou exclusão dos meus dados pessoais, conforme a LGPD.");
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
        <h1 className="mt-2 font-display text-4xl font-bold">Política de Privacidade</h1>
        <p className="mt-2 text-sm text-muted-foreground">Última atualização: {formatIsoDateBr(CURRENT_TERMS_VERSION)}</p>

        <div className={`prose prose-sm mt-8 max-w-none space-y-6 ${marca ? "text-[#e4e9f5]" : "text-[#3a2f25]"}`}>
          <section>
            <h2 className="font-display text-xl font-bold">1. Quem é o responsável</h2>
            <p>Esta política vale para o site de pedidos de <strong>{store}</strong>{settings.data?.address ? `, em ${settings.data.address}` : ""}. O restaurante vende os produtos, decide sobre o uso dos dados de quem faz pedidos e responde por eles (é o controlador, nos termos da Lei Geral de Proteção de Dados Pessoais, Lei nº 13.709/2018, a LGPD).</p>
            <p>O site funciona com o sistema <strong>Comandiva</strong>, fornecido por Maycon Meneses, que hospeda e mantém o sistema e trata os dados em nome do restaurante, seguindo as instruções dele (operador).</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">2. Quais dados coletamos</h2>
            <ul className="list-disc space-y-1 pl-5">
              <li>Nome completo</li>
              <li>Número de telefone (usado para identificar e acompanhar seus pedidos)</li>
              <li>Endereço de entrega, quando aplicável (rua, número, bairro, cidade, referência)</li>
              <li>Itens do pedido, observações e forma de pagamento escolhida</li>
              <li>Quando o pagamento é feito com cartão online, os dados do cartão são digitados diretamente na página segura da processadora de pagamento (ex.: Mercado Pago) — nosso site <strong>nunca recebe nem armazena</strong> o número do seu cartão</li>
              <li>Seu nome, telefone e último endereço também ficam salvos no navegador do aparelho em que você fez o pedido, para preencher o próximo. Para apagá-los, limpe os dados deste site no navegador</li>
            </ul>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">3. Para que usamos esses dados</h2>
            <ul className="list-disc space-y-1 pl-5">
              <li>Processar, preparar e entregar o seu pedido</li>
              <li>Entrar em contato sobre o andamento do pedido</li>
              <li>Cumprir obrigações legais e fiscais</li>
              <li>Melhorar o cardápio e o atendimento com base no histórico de pedidos</li>
            </ul>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">4. Com quem os dados são compartilhados</h2>
            <p>Só com quem é necessário para o pedido e para o sistema funcionar:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>a equipe do restaurante, para preparar e entregar o pedido;</li>
              <li>a processadora de pagamento, quando você paga pelo site;</li>
              <li>o fornecedor do sistema Comandiva e a empresa de hospedagem que ele usa. As cópias de segurança são criptografadas e podem ficar guardadas em um provedor fora do Brasil;</li>
              <li>autoridades, quando a lei ou uma ordem judicial exigir.</li>
            </ul>
            <p>Seus dados não são vendidos nem alugados para publicidade.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">5. Por quanto tempo guardamos seus dados</h2>
            <p>Guardamos os dados do seu pedido por até {DATA_RETENTION_YEARS} anos após a sua última interação com o restaurante, prazo adotado para cumprir as obrigações legais de guarda de registros comerciais e tributários. Depois desse prazo, se você não fizer novos pedidos, seus dados de identificação (nome, telefone, endereço) são anonimizados — o registro do pedido em si (itens e valores) pode ser mantido sem identificar você, para fins de auditoria e controle.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">6. Seus direitos</h2>
            <p>Você pode pedir ao restaurante, a qualquer momento e sem custo: confirmação de que trata seus dados e acesso a eles; correção; anonimização, bloqueio ou eliminação do que for desnecessário ou irregular; portabilidade; informação sobre com quem os dados são compartilhados; e a eliminação dos dados tratados com o seu consentimento. Também pode se opor a um uso irregular e reclamar à ANPD. Alguns registros podem ser mantidos quando a lei permitir ou exigir.</p>
            <p>Use o botão abaixo, que confirma o seu telefone por código, ou fale com o restaurante. Se o código não chegar, peça pelo contato do restaurante.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <a href="/meus-dados" className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary-hover no-underline">
                Ver, baixar ou apagar meus dados
              </a>
              {dataRequestHref && (
                <a href={dataRequestHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-[#25D366] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#20bd5a] no-underline">
                  Falar pelo WhatsApp
                </a>
              )}
            </div>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">7. Segurança</h2>
            <p>São usadas medidas técnicas para proteger seus dados, como conexão criptografada, controle de acesso ao painel e cópias de segurança criptografadas. Nenhum sistema é totalmente livre de riscos. Se houver um incidente que possa causar risco ou dano relevante a você, o restaurante comunicará você e a Autoridade Nacional de Proteção de Dados (ANPD), como a lei determina.</p>
          </section>

          <section>
            <h2 className="font-display text-xl font-bold">8. Contato</h2>
            <p>Dúvidas e pedidos sobre os seus dados são atendidos pelo restaurante{settings.data?.phone ? <>, pelo telefone ou WhatsApp <strong>{settings.data.phone}</strong></> : ", no contato que aparece na página inicial do site"}.</p>
          </section>

          <p className="text-xs text-muted-foreground">Versão desta política: {CURRENT_TERMS_VERSION}</p>
        </div>
      </main>
    </div>
  );
}
