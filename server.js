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

let isConnected = false;

const connectDB = async () => {
  if (isConnected) return;
  if (!process.env.MONGODB_URI) return;
  try {
    await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      bufferCommands: false,
    });
    isConnected = true;
    console.log('✅ MongoDB bağlantısı başarılı.');
  } catch (error) {
    console.error('❌ MongoDB bağlantı hatası:', error.message);
  }
};

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  verified: { type: Boolean, default: false },
  verificationToken: { type: String }
}, { timestamps: true });
const User = mongoose.models.User || mongoose.model('User', userSchema);

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

app.post('/api/register', async (req, res) => {
  await connectDB();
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
  await connectDB();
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

app.post('/api/verify', async (req, res) => {
  await connectDB();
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
