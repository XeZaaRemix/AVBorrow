// ค่าเชื่อมต่อ Supabase (โปรเจกต์เดียวกับระบบหนังสือเรียน เพื่อใช้บัญชีและข้อมูลร่วมกัน)
// publishable key เปิดเผยได้ ความปลอดภัยคุมด้วย Row Level Security · ห้ามใส่ service_role key ที่นี่
window.APP_CONFIG = {
  SUPABASE_URL: 'https://dtmnursywrwzucirutuk.supabase.co',
  SUPABASE_KEY: 'sb_publishable_-QyiPq3HVnohA8XS94IdlA_7JkGepO4',
  IDLE_LOGOUT_MINUTES: 5,
  DEFAULT_LOAN_DAYS: 7,
  MAX_ITEMS: 30,
  // รายชื่อเจ้าหน้าที่ส่งมอบอุปกรณ์ (ช่อง "รับอุปกรณ์กับใคร" หน้ายืม)
  HANDOVER_STAFF: ['นายอริย์ธัช วศินโรจนโภคิน', 'นายทวีศักดิ์ สีทะ', 'นางสาวพัชรินทร์ กองเงิน'],
};
