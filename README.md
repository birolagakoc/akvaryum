# Sınıf Akvaryumu

Node.js 22 ile proje dizininde ilk kurulum için `npm ci`, çalıştırmak için `npm start` komutunu kullanın. Uygulamayı http://127.0.0.1:8000/ adresinden açın. Arayüzü ve API'yi aynı Node sunucusu sunar.

İlk başlangıçta yerel PostgreSQL kümesi ve `akvaryum` veritabanı oluşturulur. PostgreSQL yalnızca yerel bilgisayarda 55432 portunu dinler. Uygulama portu `PORT`, yerel PostgreSQL portu `PGPORT` ile değiştirilebilir. Hazır bir PostgreSQL veritabanını kullanmak için `DATABASE_URL` ortam değişkenini ayarlayın. Bağlantı kullanıcısının ilk çalıştırmada tablo oluşturma yetkisi olmalıdır.

Öğretmenler `teachers` tablosunda, sınıfları ve öğrenci ilerlemeleri aynı satırın `classroom_state` JSONB alanında saklanır. Oturumlar `sessions` tablosundadır. Parolalar ayrı rastgele tuzlarla scrypt kullanılarak özetlenir. Yerel veritabanı ve bağlantı parolası proje içindeki özel `.data/` dizininde kalır. Bu dizini koruyun. Proje dizinini genel bir statik dosya sunucusuyla yayınlamayın.

Eski sürümden geçerken önceki tarayıcı profili ve site adresini kullanın. Aynı kullanıcı adı ve şifreyle sunucuda hesap oluşturduğunuzda uygulama eşleşen yerel sınıf kayıtlarını aktarmak için onay ister. Eski kayıtlar tarayıcıda korunur. Ziyaret özelliği, oturum açmış öğretmenlere diğer üyelerin akvaryumlarını gösterir.
