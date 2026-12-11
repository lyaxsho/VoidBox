import { useEffect, useState } from 'react';
import ProfileCard from './approved/ProfileCard/ProfileCard';

const avatars = [
  { name: 'Loop', path: 'M49 128 C31 81 84 36 140 42 C205 47 222 112 184 160 C145 207 72 185 49 128 Z M82 118 C92 146 134 160 157 137 C183 110 169 73 137 76 C110 77 75 93 82 118 Z' },
  { name: 'Fold', path: 'M48 141 C37 116 49 93 83 76 C118 58 155 43 184 68 C210 89 196 123 166 135 C140 145 150 164 129 181 C100 205 63 176 48 141 Z' },
  { name: 'Droplet', path: 'M130 33 C144 57 198 97 194 133 C190 168 166 192 129 192 C89 192 64 168 64 133 C64 97 108 62 130 33 Z' },
];

const renders = new Map<string, string>();

function chromeAvatar(path: string) {
  const cached = renders.get(path);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 224;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const shape = new Path2D(path);
  const metal = ctx.createLinearGradient(62, 34, 176, 199);
  ['#343434', '#b3b3b3', '#fafafa', '#656565', '#161616', '#bcbcbc', '#ececec', '#505050']
    .forEach((color, i) => metal.addColorStop(i / 7, color));
  ctx.fillStyle = metal;
  ctx.shadowColor = '#0009';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 11;
  ctx.fill(shape, 'evenodd');
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.clip(shape, 'evenodd');
  const sheen = ctx.createRadialGradient(94, 51, 4, 110, 74, 104);
  sheen.addColorStop(0, '#ffffffcf');
  sheen.addColorStop(0.32, '#ffffff48');
  sheen.addColorStop(1, '#00000038');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
  ctx.strokeStyle = '#ffffff6b';
  ctx.lineWidth = 1.5;
  ctx.stroke(shape);
  const image = canvas.toDataURL();
  renders.set(path, image);
  return image;
}

export default function ChromeIdentity({ account, name, handle }: { account: string; name: string; handle: string }) {
  const storageKey = 'voidbox-chrome-avatar:' + account;
  const [choice, setChoice] = useState(0);
  const [images, setImages] = useState<string[]>([]);
  useEffect(() => {
    const saved = Number(localStorage.getItem(storageKey));
    setChoice(avatars[saved] ? saved : 0);
    setImages(avatars.map(avatar => chromeAvatar(avatar.path)));
  }, [storageKey]);

  return <>
    <ProfileCard className="vb-chrome-profile" name={name} handle={handle} avatarUrl={images[choice]}
      title="Personal vault" backdropColor="#292929" radius={16} holo={0} glare={0.2}
      tiltStrength={4} parallax={0} intro={false} showUserInfo={false} />
    <div role="group" aria-label="Chrome avatar" className="mt-3 flex gap-1.5">
      {avatars.map((avatar, index) => (
        <button key={avatar.name} type="button" aria-label={avatar.name + ' avatar'} aria-pressed={choice === index}
          onClick={() => { localStorage.setItem(storageKey, String(index)); setChoice(index); }}
          className="grid size-10 place-items-center rounded-xl border border-black/10 bg-black/5 aria-pressed:border-black/60 dark:border-white/10 dark:bg-white/5 dark:aria-pressed:border-white/70">
          {images[index] && <img src={images[index]} alt="" className="size-9 object-contain" />}
        </button>
      ))}
    </div>
  </>;
}
