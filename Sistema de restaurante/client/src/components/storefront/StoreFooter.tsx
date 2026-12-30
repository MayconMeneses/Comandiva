export default function StoreFooter() {
  return <footer className="sf-foot">
    <nav aria-label="Informações"><a href="/sobre">Sobre</a><a href="/faq">Perguntas frequentes</a><a href="/politica-de-privacidade">Política de Privacidade</a><a href="/termos-de-uso">Termos de Uso</a><a href="/painel-pedidos">Painel de pedidos da equipe</a></nav>
    <p>© {new Date().getFullYear()} Comandiva. Todos os direitos reservados.</p>
    <p>Criador: Maycon Meneses · WhatsApp: (88) 99940-1565</p>
  </footer>;
}
