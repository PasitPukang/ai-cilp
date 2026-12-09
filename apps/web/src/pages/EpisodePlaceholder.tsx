import { Link } from 'react-router-dom';

export function EpisodePlaceholder() {
  return (
    <div className="page">
      <h1>แก้ไขตอน</h1>
      <div className="card empty">กำลังสร้างหน้าแก้ตอน</div>
      <Link to="/">← กลับหน้าวันนี้</Link>
    </div>
  );
}
