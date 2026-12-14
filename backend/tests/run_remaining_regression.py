import json, urllib.request, os, subprocess, sys
base=os.environ["BASE"]
def call(path, body, token=None):
    headers={"Content-Type":"application/json"}
    if token: headers["Authorization"]="Bearer "+token
    request=urllib.request.Request(base+"/api"+path, json.dumps(body).encode(), headers, method="POST")
    with urllib.request.urlopen(request) as response: return json.load(response)
auth=call("/auth/login", {"email":"demo@evolve.ai","password":"123456"})
goal=call("/goals", {"title":"两个月完成Python学习项目","detail":"已有基础，每周学习8小时","deadline":"2027-02-01"},auth["token"])
call("/goals/"+str(goal["id"])+"/plan",None,auth["token"])
for index in range(6):
    call("/homeworks", {"course":"科目"+str(index%3),"title":"演示"+str(index),"due_date":"2026-01-01"},auth["token"])
for index in range(3):
    call("/exams", {"subject":"测试","title":"演示考试","exam_date":"2027-01-01","target_score":80},auth["token"])
request=urllib.request.Request(base+"/api/exams",headers={"Authorization":"Bearer "+auth["token"]})
with urllib.request.urlopen(request) as response: exams=json.load(response)["items"]
for exam in exams[:2]:
    request=urllib.request.Request(base+"/api/exams/"+str(exam["id"]),json.dumps({"actual_score":85}).encode(),{"Content-Type":"application/json","Authorization":"Bearer "+auth["token"]},method="PATCH")
    urllib.request.urlopen(request).close()
for module in ("test_homeworks","test_new_features","test_task_categories"):
    result=subprocess.run([sys.executable,"-m","backend.tests."+module])
    if result.returncode: raise SystemExit(result.returncode)


