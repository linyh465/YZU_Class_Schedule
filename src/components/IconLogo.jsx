export default function IconLogo({ className, ...props }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} {...props}>
      <rect x="5" y="5" width="54" height="54" rx="18" fill="currentColor" opacity="0.12" />
      <rect x="12" y="15" width="40" height="37" rx="11" fill="#FDFBF7" stroke="currentColor" strokeWidth="3.5" />
      <path d="M12 27H52" stroke="currentColor" strokeWidth="3.5" />
      <path d="M21 10V19M43 10V19" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" />
      <rect x="18" y="33" width="10" height="6" rx="2.5" fill="currentColor" />
      <rect x="32" y="33" width="14" height="6" rx="2.5" fill="#D4A24E" />
      <rect x="18" y="43" width="18" height="5" rx="2.5" fill="currentColor" opacity="0.28" />
      <circle cx="43" cy="45.5" r="3" fill="currentColor" />
    </svg>
  );
}
