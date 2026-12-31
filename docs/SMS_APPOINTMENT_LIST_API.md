# API รายชื่อนัด สำหรับส่ง SMS ยืนยันนัด (`sms-appointment-list`)

ให้ทีมที่ดูแลระบบส่ง SMS ดึง **รายชื่อลูกค้าที่มีนัด** ไปส่งข้อความยืนยันนัด

- **10:00** ดึง `day=today` → ลูกค้าที่นัด **วันนี้**
- **17:00** ดึง `day=tomorrow` → ลูกค้าที่นัด **พรุ่งนี้**

วันที่คิดตามเวลาไทย (Asia/Bangkok) ดึงได้แค่สองแบบนี้ ดูย้อนหลังหรือล่วงหน้าเกินพรุ่งนี้ไม่ได้

## เรียกใช้

```
GET https://hjuvtsjjtucdirlkdgwa.supabase.co/functions/v1/sms-appointment-list?day=today
GET https://hjuvtsjjtucdirlkdgwa.supabase.co/functions/v1/sms-appointment-list?day=tomorrow
Header: Authorization: Bearer <คีย์ที่ได้รับ>
```

ตัวอย่าง (ข้อมูลสมมติ):

```bash
curl -H "Authorization: Bearer $QLASS_SMS_API_KEY" \
  "https://hjuvtsjjtucdirlkdgwa.supabase.co/functions/v1/sms-appointment-list?day=tomorrow"
```

## ตอบกลับ

```json
{
  "date": "2026-12-30",
  "day": "tomorrow",
  "total": 2,
  "customers": [
    {
      "name": "คุณสมหญิง ใจดี",
      "phone": "0812345678",
      "branchName": "สาขาขอนแก่น",
      "time": "13:00",
      "appointments": [
        { "time": "13:00", "procedure": "Pico Laser", "status": "confirmed" },
        { "time": "13:30", "procedure": "Botox", "status": "confirmed" }
      ]
    },
    {
      "name": "คุณวราภรณ์ ทองดี",
      "phone": "0898765432",
      "branchName": "สาขาสยาม",
      "time": "15:20",
      "appointments": [
        { "time": "15:20", "procedure": "Diode", "status": "pending" }
      ]
    }
  ],
  "skipped": { "invalidPhone": 3 },
  "asOf": "2026-12-29T10:00:02.118Z"
}
```

| ช่อง | ความหมาย |
| --- | --- |
| `customers` | 1 รายการ = ลูกค้า 1 คน ใน 1 สาขา — ส่ง SMS ครั้งเดียวต่อรายการ |
| `phone` | เบอร์มือถือไทย 10 หลัก รูปแบบ `0xxxxxxxxx` (แปลง `+66` ให้แล้ว) |
| `time` | เวลานัดแรกของลูกค้าคนนั้นในวันนั้น (`HH:MM`) อาจเป็น `null` ถ้าคิวไม่มีเวลา |
| `appointments` | ทุกคิวของลูกค้าคนนั้นในสาขานั้น เรียงตามเวลา |
| `status` | `pending` รอยืนยัน · `follow1`–`follow3` โทรตามแล้ว · `confirmed` ยืนยันแล้ว · `rescheduled_in` เลื่อนมาจากวันอื่น |
| `skipped.invalidPhone` | จำนวนคิวที่ตัดออกเพราะเบอร์ไม่ใช่มือถือ (ว่าง, เลขสั้น, เลขซ้ำทั้งเบอร์) |

**คิวที่ไม่อยู่ในรายชื่อ:** ยกเลิก, ไม่มาตามนัด, เลื่อนออกไปวันอื่น, มาแล้ว/เสร็จ, คิวรอที่ยังไม่มีวันเวลา

**ข้อมูลที่ไม่ส่ง:** ราคา, หมายเหตุ, ชื่อพนักงานที่ลงคิว, ประเภทลูกค้า, ห้อง/เตียง, รหัสภายในทุกชนิด

## ข้อผิดพลาด

| HTTP | `error` | ความหมาย |
| --- | --- | --- |
| 400 | `invalid_day` | ต้องใส่ `day=today` หรือ `day=tomorrow` |
| 401 | `unauthorized` | ไม่ได้ใส่คีย์ หรือคีย์ผิด |
| 405 | `method_not_allowed` | ใช้ได้เฉพาะ `GET` |
| 429 | `rate_limited` | เรียกเกิน 60 ครั้งใน 1 ชั่วโมง รอสักครู่แล้วลองใหม่ |
| 503 | `api_not_configured` | ช่องนี้ถูกปิดอยู่ (ยังไม่ได้ตั้งคีย์ หรือถูกถอนคีย์) |
| 500 | `query_failed` | ระบบขัดข้องชั่วคราว ลองใหม่ได้ |

## ข้อตกลงการใช้ข้อมูล

- ใช้ชื่อและเบอร์เพื่อส่ง SMS ยืนยันนัดเท่านั้น ห้ามนำไปใช้ทำการตลาดหรือส่งต่อ
- ไม่เก็บรายชื่อไว้นานกว่าที่จำเป็นต่อการส่งข้อความ
- เก็บคีย์ไว้ฝั่งเซิร์ฟเวอร์ ห้ามใส่ในหน้าเว็บหรือแอปมือถือ ห้ามส่งในแชทกลุ่ม
- ถ้าคีย์หลุด แจ้งคลินิกทันที คลินิกเปลี่ยนคีย์ได้โดยไม่กระทบส่วนอื่น

## สำหรับผู้ดูแลระบบ Qlass

1. รัน migration `20261228120000_sms_appointment_list.sql` (สร้าง RPC `public.sms_appointment_list_v1` และตารางบันทึกการเรียก)
2. deploy ฟังก์ชันแบบไม่ตรวจ JWT เพราะฟังก์ชันตรวจคีย์เอง
   ```bash
   supabase functions deploy sms-appointment-list --no-verify-jwt
   ```
3. สร้างคีย์ยาวอย่างน้อย 32 ตัวอักษร **ห้ามใช้ซ้ำกับคีย์ API อื่น** แล้วตั้งเป็น secret
   ```bash
   supabase secrets set QLASS_SMS_API_KEY="$(openssl rand -base64 48)"
   ```
4. ปิดฉุกเฉิน: `supabase secrets unset QLASS_SMS_API_KEY` → ฟังก์ชันตอบ 503 ทันที
5. ดูว่าถูกเรียกเมื่อไร: ตาราง `public.sms_appointment_list_calls` (เวลา วันที่ จำนวนลูกค้า — ไม่มีข้อมูลลูกค้า เก็บ 90 วัน)
