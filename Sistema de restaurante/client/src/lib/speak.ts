/** Leitura em voz alta pelo próprio aparelho, para quem lê pouco conseguir pedir. */
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

export function speak(text: string) {
  if (!canSpeak()) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "pt-BR";
  const voice = window.speechSynthesis.getVoices().find(candidate => candidate.lang.toLowerCase().startsWith("pt"));
  if (voice) utterance.voice = voice;
  utterance.rate = 0.95;
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
}

export function spokenPrice(cents: number) {
  const reais = Math.floor(cents / 100);
  const rest = cents % 100;
  const parts = [reais ? `${reais} ${reais === 1 ? "real" : "reais"}` : "", rest ? `${rest} ${rest === 1 ? "centavo" : "centavos"}` : ""].filter(Boolean);
  return parts.join(" e ") || "grátis";
}
