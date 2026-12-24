export function CampMark({ size }: { size: number }) {
  return (
    <img
      className="p9-pixel-icon"
      src="/campfire.svg"
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}
