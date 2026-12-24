import { honorById, type HonorId } from "../../shared/honors";

/** Public views receive only an earned catalog identifier, never a custom label. */
export function TitleBadge({ id }: { id?: HonorId }) {
  const honor = honorById(id);
  if (!honor) return null;
  return (
    <span
      className="title-badge"
      data-group={honor.group}
      title={honor.name + " · " + honor.hint}
    >
      {honor.title}
    </span>
  );
}

export function TitledName({
  player,
}: {
  player: { displayName: string; titleId?: HonorId };
}) {
  if (!player.titleId) return <>{player.displayName}</>;
  return (
    <span className="titled-name" title={player.displayName}>
      <span>{player.displayName}</span>
      <TitleBadge id={player.titleId} />
    </span>
  );
}
