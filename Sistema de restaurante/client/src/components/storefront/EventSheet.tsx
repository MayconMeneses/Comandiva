import type { MenuEvent } from "@/hooks/useMenuNavigation";
import Photo from "./Photo";
import Sheet from "./Sheet";

export default function EventSheet({ event, onClose }: { event: MenuEvent; onClose: () => void }) {
  return <Sheet title={event.title} onClose={onClose} cover={event.imageUrl ? <Photo src={event.imageUrl} className="sf-hero" lazy={false} /> : undefined}>{event.eventDate && <p><strong>{event.eventDate}</strong></p>}{event.description && <p>{event.description}</p>}</Sheet>;
}
