#!/bin/bash
# ============================================================
#  Sync data từ Railway production về local
#  Usage:
#    ./sync-from-railway.sh <RAILWAY_URL> [username] [password]
#
#  Ví dụ:
#    ./sync-from-railway.sh https://your-app.up.railway.app admin yourpassword
# ============================================================

set -e

RAILWAY_URL="${1:?❌ Cần truyền Railway URL. Ví dụ: ./sync-from-railway.sh https://your-app.up.railway.app}"
USERNAME="${2:-admin}"
PASSWORD="${3:-admin123}"

# Remove trailing slash
RAILWAY_URL="${RAILWAY_URL%/}"

echo "🔗 Kết nối: $RAILWAY_URL"
echo "👤 User: $USERNAME"
echo ""

# Step 1: Login và lấy session cookie
echo "🔐 Đang đăng nhập..."
COOKIE_JAR=$(mktemp)
LOGIN_RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" \
  -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
  -X POST "$RAILWAY_URL/login" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "username=$USERNAME&password=$PASSWORD" \
  -L --max-redirs 3)

# Check if login succeeded (redirect to / means success)
if ! grep -q "connect.sid" "$COOKIE_JAR" 2>/dev/null; then
  echo "❌ Đăng nhập thất bại! Kiểm tra lại username/password."
  echo "   HTTP Response: $LOGIN_RESPONSE"
  rm -f "$COOKIE_JAR"
  exit 1
fi
echo "✅ Đăng nhập thành công!"

# Step 2: Export full data
echo ""
echo "📦 Đang tải dữ liệu từ Railway..."
DATA_FILE="$(dirname "$0")/railway-data.json"

HTTP_CODE=$(curl -s -o "$DATA_FILE" -w "%{http_code}" \
  -b "$COOKIE_JAR" \
  "$RAILWAY_URL/api/export/full-data.json")

if [ "$HTTP_CODE" != "200" ]; then
  echo "❌ Export thất bại! HTTP $HTTP_CODE"
  cat "$DATA_FILE"
  rm -f "$COOKIE_JAR" "$DATA_FILE"
  exit 1
fi

# Validate JSON
if ! python3 -c "import json; json.load(open('$DATA_FILE'))" 2>/dev/null; then
  echo "❌ Dữ liệu không hợp lệ (not valid JSON)"
  rm -f "$COOKIE_JAR"
  exit 1
fi

FILE_SIZE=$(wc -c < "$DATA_FILE" | tr -d ' ')
echo "✅ Tải xong: $DATA_FILE ($FILE_SIZE bytes)"

# Step 3: Show data summary
echo ""
echo "📊 Tóm tắt dữ liệu:"
python3 -c "
import json
with open('$DATA_FILE') as f:
    d = json.load(f)
for k in ['tags','products','customers','partners','orders','inventory','settings','message_templates']:
    if k in d:
        print(f'   {k}: {len(d[k])} records')
print(f'   exported_at: {d.get(\"exported_at\", \"N/A\")}')
" 2>/dev/null || echo "   (Không parse được summary)"

# Step 4: Import vào local
echo ""
echo "📥 Import vào local server (localhost:3001)..."

# Check if local server is running
if ! curl -s "http://localhost:3001/health" > /dev/null 2>&1; then
  echo "⚠️  Local server chưa chạy! Khởi động bằng: npm start"
  echo "   Sau đó chạy lệnh import thủ công:"
  echo "   curl -X POST http://localhost:3001/api/import/full-data -H 'Content-Type: application/json' -d @$DATA_FILE"
  rm -f "$COOKIE_JAR"
  exit 0
fi

# Login to local
LOCAL_COOKIE=$(mktemp)
curl -s -o /dev/null -c "$LOCAL_COOKIE" -b "$LOCAL_COOKIE" \
  -X POST "http://localhost:3001/login" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "username=admin&password=admin123" -L

IMPORT_RESULT=$(curl -s -w "\n%{http_code}" \
  -b "$LOCAL_COOKIE" \
  -X POST "http://localhost:3001/api/import/full-data" \
  -H "Content-Type: application/json" \
  -d "@$DATA_FILE")

IMPORT_HTTP=$(echo "$IMPORT_RESULT" | tail -1)
IMPORT_BODY=$(echo "$IMPORT_RESULT" | sed '$d')

if [ "$IMPORT_HTTP" = "200" ]; then
  echo "✅ Import thành công!"
  echo "   $IMPORT_BODY"
else
  echo "❌ Import thất bại! HTTP $IMPORT_HTTP"
  echo "   $IMPORT_BODY"
fi

# Cleanup
rm -f "$COOKIE_JAR" "$LOCAL_COOKIE"

echo ""
echo "🎉 Done! Mở http://localhost:3001 để xem dữ liệu."
