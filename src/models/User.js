const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
  // 小寫版本用來保證使用者名稱不分大小寫唯一（Kage 與 kage 視為同一帳號）
  usernameLower: { type: String, trim: true, lowercase: true, maxlength: 40, unique: true, sparse: true },
  // 舊版帳號的電子郵件欄位保留相容，但新版註冊不再要求、也不顯示
  email: { type: String, unique: true, sparse: true, lowercase: true, trim: true, maxlength: 160 },
  // 只儲存 bcrypt 雜湊，絕不儲存明文密碼
  passwordHash: { type: String, required: true },
  // 第一個註冊的帳號自動成為管理員（admin），其餘為一般使用者
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
}, { timestamps: true });

userSchema.pre('validate', function setUsernameLower() {
  if (this.username) this.usernameLower = this.username.trim().toLowerCase();
});

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
