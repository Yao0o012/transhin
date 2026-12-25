import mark from '../assets/mark.svg';

export function Brand() {
  return (
    <div className="flex items-center gap-2 text-lg font-bold tracking-tight">
      <img src={mark} alt="" width="28" height="28" />
      Transhin
    </div>
  );
}
