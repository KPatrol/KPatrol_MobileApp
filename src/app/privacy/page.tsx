import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Chính sách bảo mật · K-Patrol',
  description:
    'Cách K-Patrol thu thập, sử dụng và bảo vệ dữ liệu vận hành robot và thông tin tài khoản người dùng.',
};

const sections = [
  {
    heading: '1. Thông tin chúng tôi thu thập',
    body: 'K-Patrol thu thập (i) thông tin tài khoản như email, tên hiển thị và mật khẩu băm; (ii) dữ liệu vận hành robot như log telemetry, vị trí, trạng thái pin, sự kiện phát hiện; (iii) ảnh chụp từ camera khi có sự kiện cảnh báo; và (iv) các nhật ký kỹ thuật cần thiết cho việc gỡ lỗi và đảm bảo an toàn hệ thống.',
  },
  {
    heading: '2. Mục đích sử dụng',
    body: 'Dữ liệu được sử dụng để vận hành robot, hiển thị trạng thái thời gian thực, kích hoạt cảnh báo phù hợp với cấu hình của bạn, cải thiện độ chính xác của các mô hình phát hiện, và đáp ứng yêu cầu hỗ trợ. Chúng tôi không bán dữ liệu cá nhân cho bên thứ ba.',
  },
  {
    heading: '3. Lưu trữ và bảo mật',
    body: 'Mật khẩu được băm bằng thuật toán an toàn (bcrypt/argon2) và không thể khôi phục về dạng rõ. Kênh truyền tải sử dụng TLS, MQTT bắt buộc xác thực và mã hoá. Cơ sở dữ liệu chỉ truy cập được trong nội bộ. Hình ảnh sự kiện được lưu giới hạn trong thời gian cần thiết để xác minh và phân tích.',
  },
  {
    heading: '4. Chia sẻ dữ liệu',
    body: 'Chúng tôi chỉ chia sẻ dữ liệu với (i) thành viên trong tổ chức của bạn theo phân quyền RBAC; (ii) nhà cung cấp dịch vụ hạ tầng (lưu trữ, email giao dịch) đã ký thỏa thuận bảo mật; (iii) cơ quan chức năng khi có yêu cầu hợp pháp.',
  },
  {
    heading: '5. Quyền của người dùng',
    body: 'Bạn có quyền truy cập, chỉnh sửa, xuất hoặc yêu cầu xoá dữ liệu cá nhân của mình. Một số dữ liệu vận hành có thể được giữ lại ở dạng ẩn danh phục vụ phân tích an toàn và cải tiến hệ thống. Yêu cầu liên quan đến quyền riêng tư được phản hồi trong tối đa 30 ngày làm việc.',
  },
  {
    heading: '6. Cookie và lưu trữ cục bộ',
    body: 'Ứng dụng K-Patrol sử dụng cookie và localStorage để duy trì phiên đăng nhập, lưu tuỳ chọn ngôn ngữ/giao diện, và đệm dữ liệu cho chế độ offline của PWA. Không có cookie quảng cáo hay theo dõi giữa các trang web bên ngoài.',
  },
  {
    heading: '7. Trẻ em',
    body: 'K-Patrol không dành cho người dưới 16 tuổi. Nếu phát hiện tài khoản thuộc trẻ em, chúng tôi sẽ vô hiệu hóa và xoá dữ liệu liên quan trong thời gian hợp lý.',
  },
  {
    heading: '8. Thay đổi chính sách',
    body: 'Khi chính sách được cập nhật, chúng tôi sẽ đăng phiên bản mới tại trang này và thông báo trong ứng dụng nếu thay đổi có ảnh hưởng đáng kể đến quyền của bạn.',
  },
  {
    heading: '9. Liên hệ về quyền riêng tư',
    body: 'Mọi câu hỏi hoặc yêu cầu liên quan đến quyền riêng tư xin gửi qua mục Cài đặt > Hỗ trợ trong ứng dụng. Chúng tôi cam kết phản hồi trung thực và nhanh chóng.',
  },
];

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-dark-bg py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <Link
          href="/register"
          className="inline-flex items-center gap-2 text-sm text-dark-muted hover:text-kpatrol-300 transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Quay lại đăng ký
        </Link>

        <div className="mt-6 flex items-center gap-3">
          <Image
            src="/logo.png"
            alt="K-Patrol"
            width={40}
            height={40}
            className="object-contain"
          />
          <span className="text-xl font-bold text-gradient">K-Patrol</span>
        </div>

        <header className="mt-8 flex items-start gap-4">
          <span className="mt-1 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-kpatrol-500/15 ring-1 ring-kpatrol-400/40">
            <ShieldCheck className="h-5 w-5 text-kpatrol-300" />
          </span>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-dark-text">
              Chính sách bảo mật
            </h1>
            <p className="mt-1 text-sm text-dark-muted">
              Cập nhật lần cuối: tháng 5 năm 2026
            </p>
          </div>
        </header>

        <div className="mt-8 space-y-6">
          {sections.map((section) => (
            <section
              key={section.heading}
              className="rounded-2xl bg-dark-surface/60 ring-1 ring-dark-border p-5 sm:p-6"
            >
              <h2 className="text-base sm:text-lg font-semibold text-dark-text">
                {section.heading}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-dark-muted">
                {section.body}
              </p>
            </section>
          ))}
        </div>

        <footer className="mt-10 text-center text-xs text-dark-muted">
          <p>
            Cần xem thêm?{' '}
            <Link href="/terms" className="text-kpatrol-400 hover:text-kpatrol-300">
              Điều khoản sử dụng
            </Link>{' '}
            · Hoặc liên hệ qua mục Cài đặt &gt; Hỗ trợ.
          </p>
        </footer>
      </div>
    </div>
  );
}
