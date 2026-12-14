"""由本机维护者显式设置管理员，公开注册始终创建普通用户。"""
import argparse
from sqlalchemy import select
from .db import Base, engine, migrate, SessionLocal
from .models import User

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("email", help="已注册账号的邮箱")
    args = parser.parse_args()
    Base.metadata.create_all(engine)
    migrate()
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == args.email.strip().lower()))
        if user is None:
            parser.error("账号不存在，请先注册")
        user.role = "admin"
        db.commit()
        print("管理员角色已设置")

if __name__ == "__main__":
    main()
