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

// ============ HAFTALIK YENİ ARAÇ BİLDİRİM MAİLİ (Vercel Cron) ============
// Notion database'inden onaylı araçları çeker, son 7 gün içinde eklenmiş olanları
// tüm doğrulanmış kullanıcılara mailler.
// Vercel cron tetikler: vercel.json içinde "schedule": "0 9 * * 1" (her Pazartesi 09:00 UTC)

// Notion'dan veri çek — Kullanıcının gerçek şemasına uyarlı:
//   Site Adı (title), Aktif (checkbox), Bölüm (relation),
//   Etiketler (multi_select), Kısa Açıklama (rich_text),
//   Link (url), Resmi Açıklama (rich_text)
// Tarih filtresi: Notion'ın otomatik created_time (son 7 gün)
async function fetchToolsFromNotion() {
  if (!process.env.NOTION_TOKEN || !process.env.NOTION_DATABASE_ID) {
    throw new Error('NOTION_TOKEN ve NOTION_DATABASE_ID env değişkenleri gerekli.');
  }
  const { Client } = require('@notionhq/client');
  const notion = new Client({ auth: process.env.NOTION_TOKEN });

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  // Notion alan isimleri — gerekirse env ile özelleştirilebilir
  const F = {
    name: process.env.NOTION_FIELD_NAME || 'Site Adı',
    url: process.env.NOTION_FIELD_URL || 'Link',
    category: process.env.NOTION_FIELD_CATEGORY || 'Bölüm',
    tags: process.env.NOTION_FIELD_TAGS || 'Etiketler',
    shortDesc: process.env.NOTION_FIELD_SHORT_DESC || 'Kısa Açıklama',
    officialDesc: process.env.NOTION_FIELD_OFFICIAL_DESC || 'Resmi Açıklama',
    active: process.env.NOTION_FIELD_ACTIVE || 'Aktif'
  };

  // Filtre: Aktif=true AND son 7 gün içinde oluşturulmuş
  const response = await notion.databases.query({
    database_id: process.env.NOTION_DATABASE_ID,
    filter: {
      and: [
        { property: F.active, checkbox: { equals: true } },
        { timestamp: 'created_time', created_time: { on_or_after: sevenDaysAgo.toISOString() } }
      ]
    },
    sorts: [{ timestamp: 'created_time', direction: 'descending' }]
  });

  // Bölüm (relation) için related page'lerin başlığını çekecek yardımcı
  const relationTitleCache = {};
  async function resolveRelationTitles(pageIds) {
    if (!pageIds || pageIds.length === 0) return '';
    const titles = [];
    for (const id of pageIds) {
      if (relationTitleCache[id]) { titles.push(relationTitleCache[id]); continue; }
      try {
        const page = await notion.pages.retrieve({ page_id: id });
        const titleProp = Object.values(page.properties).find(p => p.type === 'title');
        const title = titleProp ? titleProp.title.map(t => t.plain_text).join('') : '';
        relationTitleCache[id] = title;
        titles.push(title);
      } catch (e) {
        // bağlantı çözümlenemezse atla
      }
    }
    return titles.join(', ');
  }

  // Notion sonucunu temiz formata çevir
  const getText = (prop) => {
    if (!prop) return '';
    if (prop.title) return prop.title.map(t => t.plain_text).join('');
    if (prop.rich_text) return prop.rich_text.map(t => t.plain_text).join('');
    return '';
  };

  const tools = [];
  for (const page of response.results) {
    const props = page.properties;
    const name = getText(props[F.name]);
    const url = props[F.url] && props[F.url].url ? props[F.url].url : '';
    if (!name || !url) continue;

    // Açıklama: önce Kısa Açıklama, yoksa Resmi Açıklama
    let description = getText(props[F.shortDesc]) || getText(props[F.officialDesc]) || '';

    // Bölüm relation'ını çöz
    let category = '';
    if (props[F.category] && props[F.category].relation) {
      const pageIds = props[F.category].relation.map(r => r.id);
      category = await resolveRelationTitles(pageIds);
    } else if (props[F.category] && props[F.category].select) {
      category = props[F.category].select.name;
    }

    // Linkin başına https:// yoksa ekle (Notion bazen kısa kaydeder)
    let finalUrl = url;
    if (!/^https?:\/\//i.test(finalUrl)) {
      finalUrl = 'https://' + finalUrl.replace(/^\/+/, '');
    }

    tools.push({
      name,
      url: finalUrl,
      category,
      tags: props[F.tags] && props[F.tags].multi_select ? props[F.tags].multi_select.map(t => t.name) : [],
      description,
      addedDate: page.created_time
    });
  }

  return tools;
}

async function sendWeeklyNewsletter() {
  let recent = [];
  let source = 'notion';

  // Önce Notion'dan dene
  try {
    recent = await fetchToolsFromNotion();
  } catch (notionErr) {
    console.warn('Notion entegrasyonu kullanılamadı, fallback JSON deneniyor:', notionErr.message);
    source = 'fallback-json';
    // Fallback: data/newTools.json
    const fs = require('fs');
    const path = require('path');
    const dataPath = path.join(__dirname, 'data', 'newTools.json');
    if (fs.existsSync(dataPath)) {
      const data = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));
      const all = data.weeklyAdditions || [];
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      recent = all.filter(t => t.addedDate && new Date(t.addedDate) >= sevenDaysAgo);
    } else {
      return { ok: false, message: 'Notion bağlanamadı ve fallback JSON da yok: ' + notionErr.message, sent: 0 };
    }
  }

  if (recent.length === 0) {
    return { ok: true, message: 'Bu hafta yeni eklenen araç yok, mail gönderilmedi.', sent: 0, total: 0, source };
  }

  // Kullanıcıları çek (sadece doğrulanmış olanlar)
  const users = await User.find({ verified: true }).lean();
  if (!users.length) {
    return { ok: true, message: 'Doğrulanmış kullanıcı yok.', sent: 0, total: 0 };
  }

  // HTML mail içeriği
  const toolsHtml = recent.map(t => `
    <li style="padding: 14px 0; border-bottom: 1px solid #e2dfd6;">
      <div style="font-family: Georgia, serif; font-size: 16px; font-weight: 500; color: #15171a; margin-bottom: 4px;">
        <a href="${t.url}" style="color: #3d5f4c; text-decoration: none;">${t.name}</a>
      </div>
      <div style="font-size: 13px; color: #4d4f4a; line-height: 1.5; margin-bottom: 6px;">
        ${t.description || ''}
      </div>
      <div style="font-size: 11px; color: #82847d; letter-spacing: .08em; text-transform: uppercase;">
        ${t.category || ''}${t.tags && t.tags.length ? ' · ' + t.tags.join(' · ') : ''}
      </div>
    </li>
  `).join('');

  const siteUrl = `https://${process.env.VERCEL_URL || 'lextrack-ufrp.vercel.app'}`;
  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; background: #efece2; padding: 32px 24px;">
      <div style="background: #1a1d1b; color: #ebe8de; padding: 24px; border-bottom: 2px solid #3d5f4c;">
        <h1 style="margin: 0; font-family: Georgia, serif; font-weight: 500; font-size: 22px;">LexTrack</h1>
        <div style="font-size: 11px; letter-spacing: .14em; text-transform: uppercase; opacity: .7; margin-top: 4px;">Haftalık Bülten</div>
      </div>
      <div style="background: #faf8f1; padding: 28px 24px;">
        <h2 style="font-family: Georgia, serif; font-weight: 500; font-size: 22px; color: #15171a; margin: 0 0 8px; letter-spacing: -.01em;">
          Bu hafta yeni eklenen ${recent.length} legaltech
        </h2>
        <p style="color: #4d4f4a; font-size: 14px; line-height: 1.6; margin: 0 0 24px;">
          LexTrack'e bu hafta eklenen araçların özetini sunuyoruz. Detaylar için her aracın adına tıklayabilirsin.
        </p>
        <ul style="list-style: none; padding: 0; margin: 0;">${toolsHtml}</ul>
        <div style="margin-top: 28px; text-align: center;">
          <a href="${siteUrl}" style="display: inline-block; background: #3d5f4c; color: #f5f3eb; text-decoration: none; padding: 12px 24px; border-radius: 4px; font-size: 14px; font-weight: 500;">Tüm Araçları Gör →</a>
        </div>
      </div>
      <div style="background: #1a1d1b; color: #9c9d95; padding: 16px 24px; font-size: 11px; text-align: center; border-top: 2px solid #3d5f4c;">
        Bu mail LexTrack kayıtlı kullanıcılarına otomatik gönderilmektedir.<br>
        <strong style="color: #ebe8de; font-family: Georgia, serif; font-style: italic; font-weight: 500;">LexTrack</strong> · Legaltech Keşif Rehberi · 2026
      </div>
    </div>
  `;

  let sent = 0;
  const errors = [];
  for (const user of users) {
    try {
      await transporter.sendMail({
        from: `"LexTrack" <${process.env.EMAIL_USER}>`,
        to: user.email,
        subject: `LexTrack — Bu hafta ${recent.length} yeni legaltech eklendi`,
        html: htmlBody
      });
      sent++;
    } catch (e) {
      console.error('Mail gönderim hatası:', user.email, e.message);
      errors.push({ email: user.email, error: e.message });
    }
  }
  return { ok: true, sent, total: users.length, tools: recent.length, source, errors };
}

// GET endpoint — Vercel Cron bunu tetikler
app.get('/api/cron/weekly-newsletter', async (req, res) => {
  // Vercel Cron'dan gelen istekleri doğrula (CRON_SECRET varsa kontrol et)
  const authHeader = req.headers['authorization'] || '';
  if (process.env.CRON_SECRET) {
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return res.status(401).json({ message: 'Unauthorized' });
    }
  }
  try {
    const result = await sendWeeklyNewsletter();
    res.status(200).json(result);
  } catch (e) {
    console.error('Newsletter error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// DEBUG endpoint — Notion'dan ne geliyor görmek için (geçici, sonra silinebilir)
app.get('/api/cron/debug-notion', async (req, res) => {
  try {
    const diagnostics = {
      hasToken: !!process.env.NOTION_TOKEN,
      hasDatabaseId: !!process.env.NOTION_DATABASE_ID,
      databaseIdPreview: process.env.NOTION_DATABASE_ID ? process.env.NOTION_DATABASE_ID.slice(0, 8) + '...' : null,
      timestamp: new Date().toISOString()
    };

    if (!process.env.NOTION_TOKEN || !process.env.NOTION_DATABASE_ID) {
      return res.status(200).json({ ok: false, error: 'Token veya Database ID eksik', diagnostics });
    }

    const { Client } = require('@notionhq/client');
    const notion = new Client({ auth: process.env.NOTION_TOKEN });

    // Önce hiç filtre olmadan ilk 5 kaydı çek — database'e erişim var mı?
    try {
      const allResponse = await notion.databases.query({
        database_id: process.env.NOTION_DATABASE_ID,
        page_size: 5
      });
      diagnostics.totalAccessible = allResponse.results.length;
      diagnostics.firstFewTitles = allResponse.results.map(p => {
        const titleProp = Object.values(p.properties).find(prop => prop.type === 'title');
        return {
          title: titleProp ? titleProp.title.map(t => t.plain_text).join('') : '(başlıksız)',
          createdTime: p.created_time,
          propertyNames: Object.keys(p.properties)
        };
      });
    } catch (e) {
      diagnostics.accessError = e.message;
      return res.status(200).json({ ok: false, error: 'Database erişimi başarısız', diagnostics });
    }

    // Şimdi gerçek filtreyi dene
    try {
      const tools = await fetchToolsFromNotion();
      diagnostics.filteredTools = tools.map(t => ({
        name: t.name,
        url: t.url,
        category: t.category,
        tags: t.tags,
        addedDate: t.addedDate
      }));
      diagnostics.filteredCount = tools.length;
    } catch (e) {
      diagnostics.filterError = e.message;
    }

    return res.status(200).json({ ok: true, diagnostics });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST endpoint — manuel test için (sahibinin kendi test edebilmesi için)
app.post('/api/test-newsletter', async (req, res) => {
  const { secret } = req.body || {};
  // ADMIN_SECRET env değişkeni varsa onunla doğrula
  if (process.env.ADMIN_SECRET && secret !== process.env.ADMIN_SECRET) {
    return res.status(401).json({ message: 'Yanlış secret' });
  }
  try {
    const result = await sendWeeklyNewsletter();
    res.status(200).json(result);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = app;
if (process.env.NODE_ENV !== 'production') {
  app.listen(PORT, () => console.log(`🚀 Sunucu http://localhost:${PORT} adresinde çalışıyor.`));
}
