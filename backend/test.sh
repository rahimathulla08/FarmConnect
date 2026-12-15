#!/bin/bash
# Smoke/RBAC test: run with server on :3000
B=http://localhost:3000; PASS=0; FAILN=0
j(){ python3 -c "import sys,json;d=json.load(sys.stdin);print(eval('d'+sys.argv[1]))" "$1"; }
chk(){ if [ "$2" == "$3" ]; then PASS=$((PASS+1)); echo "PASS $1"; else FAILN=$((FAILN+1)); echo "FAIL $1 (got $2, want $3)"; fi; }
code(){ curl -s -o /dev/null -w '%{http_code}' "$@"; }
AT=$(curl -s $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@farmconnect.com","password":"FarmAdmin@123"}' | j "['data']['token']")
RT=$(curl -s $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"ravi@farmconnect.com","password":"FarmOfficer@123"}' | j "['data']['token']")
A="Authorization: Bearer $AT"; R="Authorization: Bearer $RT"; H='Content-Type: application/json'
chk "bad login 401" $(code $B/api/auth/login -H "$H" -d '{"email":"admin@farmconnect.com","password":"x"}') 401
chk "setup-admin disabled" $(code $B/api/auth/setup-admin -H "$H" -d '{"setup_key":"setup123","name":"x","email":"x@x.com","password":"abcdefgh"}') 403
chk "no token 401" $(code $B/api/farmers) 401
chk "admin dashboard" $(curl -s $B/api/dashboard/admin -H "$A" | j "['data']['total_plots']") 2
chk "officer dashboard area" $(curl -s $B/api/dashboard/officer -H "$R" | j "['data']['total_area_acres']") 2.5
chk "officer blocked from admin API" $(code $B/api/dashboard/admin -H "$R") 403
chk "officer cannot create officer" $(code -X POST $B/api/users/field-officers -H "$R" -H "$H" -d '{}') 403
OID=$(curl -s $B/api/users/field-officers -H "$A" -H "$H" -d '{"name":"Sita","email":"sita@fc.com","assigned_district":"Nalgonda","temporary_password":"Temp@12345"}' | j "['data']['id']")
chk "create officer" $([ -n "$OID" ] && echo ok) ok
chk "duplicate officer 409" $(code $B/api/users/field-officers -H "$A" -H "$H" -d '{"name":"Sita","email":"sita@fc.com","assigned_district":"N","temporary_password":"Temp@12345"}') 409
ST=$(curl -s $B/api/auth/login -H "$H" -d '{"email":"sita@fc.com","password":"Temp@12345"}' | j "['data']['token']"); S="Authorization: Bearer $ST"
chk "must_change_password flag" $(curl -s $B/api/auth/profile -H "$S" | j "['data']['must_change_password']") True
chk "change password" $(code $B/api/auth/change-password -H "$S" -H "$H" -d '{"current_password":"Temp@12345","new_password":"NewPass@123"}') 200
GOOD='{"name":"Lakshmi","father_name":"Raju","phone":"9111111111","village":"V","district":"D","state":"TS","plots":[{"survey_number":"1/1","area_acres":0.5,"boundary":[{"lat":17.45,"lng":78.45},{"lat":17.45,"lng":78.46},{"lat":17.46,"lng":78.46},{"lat":17.46,"lng":78.45}]}]}'
FID=$(curl -s $B/api/farmers -H "$S" -H "$H" -d "$GOOD" | j "['data']['id']")
chk "register farmer+plot" $([ -n "$FID" ] && echo ok) ok
BAD='{"name":"Bad","phone":"1","village":"V","district":"D","state":"TS","plots":[{"survey_number":"1","area_acres":1,"boundary":[{"lat":0,"lng":0},{"lat":1,"lng":1},{"lat":0,"lng":1},{"lat":1,"lng":0}]}]}'
chk "self-intersecting rejected" $(code $B/api/farmers -H "$S" -H "$H" -d "$BAD") 400
chk "lat>90 rejected" $(code $B/api/farmers -H "$S" -H "$H" -d '{"name":"B","phone":"1","village":"V","district":"D","state":"T","plots":[{"survey_number":"1","area_acres":1,"boundary":[{"lat":91,"lng":0},{"lat":1,"lng":1},{"lat":0,"lng":1}]}]}') 400
chk "rollback: Bad not saved" $(curl -s "$B/api/farmers?search=Bad" -H "$A" | j "['data'].__len__()") 0
chk "2 points rejected" $(code $B/api/farmers/$FID/plots -H "$S" -H "$H" -d '{"survey_number":"2","area_acres":1,"boundary":[{"lat":1,"lng":1},{"lat":2,"lng":2}]}') 400
chk "owner sees own" $(curl -s $B/api/farmers -H "$S" | j "['data'].__len__()") 1
chk "Ravi cannot read Sita's farmer (404)" $(code $B/api/farmers/$FID -H "$R") 404
chk "Ravi cannot edit Sita's farmer" $(code -X PUT $B/api/farmers/$FID -H "$R" -H "$H" -d '{"name":"hack"}') 404
chk "Ravi cannot delete Sita's farmer" $(code -X DELETE $B/api/farmers/$FID -H "$R") 404
PID=$(curl -s $B/api/farmers/$FID/plots -H "$S" | j "['data'][0]['id']")
chk "Ravi cannot edit Sita's plot" $(code -X PUT $B/api/plots/$PID -H "$R" -H "$H" -d '{"area_acres":9}') 404
chk "Ravi cannot add plot to Sita's farmer" $(code $B/api/farmers/$FID/plots -H "$R" -H "$H" -d '{}') 404
chk "admin sees all (2)" $(curl -s $B/api/farmers -H "$A" | j "['data'].__len__()") 2
chk "admin filter by officer" $(curl -s "$B/api/farmers?officer_id=$OID" -H "$A" | j "['data'].__len__()") 1
chk "admin edits any farmer" $(code -X PUT $B/api/farmers/$FID -H "$A" -H "$H" -d '{"village":"NewVillage"}') 200
chk "calculated area present" $(curl -s $B/api/farmers/$FID -H "$S" | j "['data']['plots'][0]['calculated_area_acres']>0") True
python3 -c "
import struct,zlib
def ch(t,d):c=struct.pack('>I',len(d))+t+d;return c+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
open('/tmp/s.png','wb').write(b'\x89PNG\r\n\x1a\n'+ch(b'IHDR',struct.pack('>IIBBBBB',1,1,8,2,0,0,0))+ch(b'IDAT',zlib.compress(b'\x00\xff\xff\xff'))+ch(b'IEND',b''))"
echo notpng > /tmp/fake.png
chk "signature upload" $(code $B/api/farmers/$FID/signature -H "$S" -F signature=@/tmp/s.png) 200
chk "fake png rejected" $(code $B/api/farmers/$FID/signature -H "$S" -F signature=@/tmp/fake.png) 400
chk "signature download (owner)" $(code $B/api/farmers/$FID/signature -H "$S") 200
chk "signature blocked (other officer)" $(code $B/api/farmers/$FID/signature -H "$R") 404
chk "signature needs auth" $(code $B/api/farmers/$FID/signature) 401
chk "deactivate officer" $(code -X PATCH $B/api/users/field-officers/$OID/status -H "$A" -H "$H" -d '{"is_active":false}') 200
chk "deactivated token rejected" $(code $B/api/auth/profile -H "$S") 401
chk "delete officer cascades" $(code -X DELETE $B/api/users/field-officers/$OID -H "$A") 200
chk "farmers gone after cascade" $(curl -s $B/api/farmers -H "$A" | j "['data'].__len__()") 1
chk "no password_hash leak" $(curl -s $B/api/auth/profile -H "$A" | grep -c password_hash) 0
echo "== $PASS passed, $FAILN failed"
