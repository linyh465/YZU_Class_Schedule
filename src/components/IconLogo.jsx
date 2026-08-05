export default function IconLogo({ className }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" className={className}>
      <rect x="15" y="20" width="70" height="70" rx="16" fill="#FAF8F5" stroke="currentColor" strokeWidth="6" />
      <path d="M15 42H85" stroke="currentColor" strokeWidth="6" />
      <rect x="30" y="8" width="10" height="22" rx="5" fill="#9C5A5A" />
      <rect x="60" y="8" width="10" height="22" rx="5" fill="#9C5A5A" />
      <rect x="25" y="52" width="20" height="10" rx="3" fill="currentColor" />
      <rect x="55" y="52" width="20" height="10" rx="3" fill="currentColor" opacity="0.5" />
      <rect x="25" y="70" width="20" height="10" rx="3" fill="#9C5A5A" />
    </svg>
  );
}
