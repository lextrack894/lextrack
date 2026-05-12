require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
const nodemailer = require('nodemailer');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

const connectDB = async () => {
  if (!process.env.MONGODB_URI) return;
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('✅ MongoDB bağlantısı başarılı.');
  } catch (error) {
    console.error('❌ MongoDB bağlantı hatası:', error.message);
  }
};
connectDB();

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  verified: { type: Boolean, default: false },
  verificationToken: { type: String },
  resetToken: { type: String },
  resetTokenExpiry: { type: Date }
}, { timestamps: true });

const User = mongoose.models.User || mongoose.model('User', userSchema);

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (await User.findOne({ email })) return res.status(400).json({ message: 'Bu e-posta zaten kayıtlı.' });
    
    const token = crypto.randomBytes(32).toString('hex');
    const newUser = new User({ name, email, password, verificationToken: token });
    await newUser.save();

    const verifyUrl = `${req.protocol}://${req.get('host')}/#verify=${token}&email=${email}`;
    const mailOptions = {
      from: `"LexTrack" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: 'LexTrack - Hesabınızı Doğrulayın',
      html: `<h2>Hoş Geldiniz!</h2><p>Hesabınızı onaylamak için <a href="${verifyUrl}">buraya tıklayın</a>.</p>`
    };

    if (process.env.EMAIL_USER && process.env.EMAIL_USER !== 'seninmailin@gmail.com') {
      await transporter.sendMail(mailOptions);
    } else {
      console.log('⚠️ E-posta ayarları yapılmadığı için mail gönderilemedi. Doğrulama Linki:', verifyUrl);
    }
    res.status(201).json({ message: 'Kayıt başarılı. Lütfen e-postanızı kontrol edin.' });
  } catch (error) {
    console.error('SERVER ERROR (Register):', error);
    res.status(500).json({ message: 'Kayıt sırasında hata oluştu: ' + error.message });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email, password });
    if (!user) return res.status(401).json({ message: 'E-posta veya şifre hatalı.' });
    if (!user.verified) return res.status(403).json({ message: 'Hesabınız henüz doğrulanmamış.' });
    res.status(200).json({ message: 'Giriş başarılı.', user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    res.status(500).json({ message: 'Giriş işlemi sırasında hata oluştu.' });
  }
});

// ============ ŞİFRE DEĞİŞTİR (giriş yapmış kullanıcı) ============
app.post('/api/change-password', async (req, res) => {
  try {
    const { email, oldPassword, newPassword } = req.body;
    if (!email || !oldPassword || !newPassword) {
      return res.status(400).json({ message: 'Eksik bilgi.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ message: 'Yeni şifre en az 8 karakter olmalıdır.' });
    }
    const user = await User.findOne({ email, password: oldPassword });
    if (!user) return res.status(401).json({ message: 'Mevcut şifre hatalı.' });
    user.password = newPassword;
    await user.save();
    res.status(200).json({ message: 'Şifre güncellendi.' });
  } catch (error) {
    console.error('SERVER ERROR (Change Password):', error);
    res.status(500).json({ message: 'İşlem sırasında hata: ' + error.message });
  }
});

// ============ ŞİFREMİ UNUTTUM — Reset linki gönder ============
app.post('/api/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ message: 'E-posta gerekli.' });
    const user = await User.findOne({ email });
    // Güvenlik: kullanıcı bulunamasa bile başarılı mesajı dön (varlık ifşası önlenir)
    if (!user) {
      return res.status(200).json({ message: 'Eğer kayıtlı ise, sıfırlama bağlantısı gönderildi.' });
    }
    const token = crypto.randomBytes(32).toString('hex');
    user.resetToken = token;
    user.resetTokenExpiry = new Date(Date.now() + 1000 * 60 * 60); // 1 saat geçerli
    await user.save();
    const resetUrl = `${req.protocol}://${req.get('host')}/#reset=${token}&email=${encodeURIComponent(email)}`;
    const mailOptions = {
      from: `"LexTrack" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: 'LexTrack - Şifre Sıfırlama Bağlantısı',
      html: `<h2>Şifre Sıfırlama</h2>
             <p>Hesabın için şifre sıfırlama talebi aldık. Yeni şifreni belirlemek için <a href="${resetUrl}">buraya tıkla</a>.</p>
             <p>Bu bağlantı 1 saat geçerlidir. Eğer sen istemediysen bu maili dikkate alma.</p>`
    };
    if (process.env.EMAIL_USER) {
      await transporter.sendMail(mailOptions);
    } else {
      console.log('⚠️ E-posta yok. Reset linki:', resetUrl);
    }
    res.status(200).json({ message: 'Eğer kayıtlı ise, sıfırlama bağlantısı gönderildi.' });
  } catch (error) {
    console.error('SERVER ERROR (Forgot Password):', error);
    res.status(500).json({ message: 'İşlem sırasında hata: ' + error.message });
  }
});

// ============ ŞİFRE SIFIRLAMA — Token ile yeni şifre belirle ============
app.post('/api/reset-password', async (req, res) => {
  try {
    const { email, token, newPassword } = req.body;
    if (!email || !token || !newPassword) {
      return res.status(400).json({ message: 'Eksik bilgi.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ message: 'Şifre en az 8 karakter olmalıdır.' });
    }
    const user = await User.findOne({ email, resetToken: token });
    if (!user) return res.status(400).json({ message: 'Geçersiz veya süresi dolmuş bağlantı.' });
    if (!user.resetTokenExpiry || user.resetTokenExpiry < new Date()) {
      return res.status(400).json({ message: 'Sıfırlama bağlantısının süresi dolmuş.' });
    }
    user.password = newPassword;
    user.resetToken = undefined;
    user.resetTokenExpiry = undefined;
    await user.save();
    res.status(200).json({ message: 'Şifre güncellendi.' });
  } catch (error) {
    console.error('SERVER ERROR (Reset Password):', error);
    res.status(500).json({ message: 'İşlem sırasında hata: ' + error.message });
  }
});


app.post('/api/verify', async (req, res) => {
  try {
    const { email, token } = req.body;
    const user = await User.findOne({ email, verificationToken: token });
    if (!user) return res.status(400).json({ message: 'Geçersiz veya süresi dolmuş doğrulama.' });
    
    user.verified = true;
    user.verificationToken = undefined;
    await user.save();
    res.status(200).json({ message: 'Hesap doğrulandı.', user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    res.status(500).json({ message: 'Doğrulama hatası.' });
  }
});

module.exports = app;
if (process.env.NODE_ENV !== 'production') {
  app.listen(PORT, () => console.log(`🚀 Sunucu http://localhost:${PORT} adresinde çalışıyor.`));
}
