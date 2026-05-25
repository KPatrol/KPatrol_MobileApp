import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, FileText } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Điều khoản sử dụng · K-Patrol',
  description:
    'Điều khoản sử dụng dịch vụ giám sát và điều khiển robot tuần tra K-Patrol.',
};

const sections = [
  {
    heading: '1. Chấp nhận điều khoản',
    body: 'Bằng việc tạo tài khoản hoặc sử dụng bất kỳ phần nào của nền tảng K-Patrol (bao gồm ứng dụng PWA, bảng điều khiển web, API và các phần cứng robot đi kèm), bạn xác nhận rằng đã đọc, hiểu và đồng ý chịu sự ràng buộc của các điều khoản này. Nếu không đồng ý, vui lòng ngừng sử dụng dịch vụ.',
  },
  {
    heading: '2. Phạm vi dịch vụ',
    body: 'K-Patrol cung cấp giải pháp tích hợp gồm robot tuần tra trong nhà, giao thức MQTT thời gian thực, ứng dụng điều khiển và lưu trữ dữ liệu vận hành. Một số tính năng (ví dụ: phát hiện đối tượng, cảnh báo tiệm cận, lập tuyến tuần tra) yêu cầu kết nối mạng ổn định và phần cứng được cấu hình đúng.',
  },
  {
    heading: '3. Tài khoản và bảo mật',
    body: 'Bạn chịu trách nhiệm bảo quản thông tin đăng nhập, không chia sẻ mật khẩu cho bên thứ ba và thông báo ngay cho chúng tôi nếu nghi ngờ có truy cập trái phép. K-Patrol có quyền tạm khoá tài khoản nếu phát hiện hành vi đe dọa an toàn hệ thống.',
  },
  {
    heading: '4. Sử dụng hợp pháp',
    body: 'Bạn cam kết chỉ sử dụng robot và dữ liệu thu thập trong các khu vực mà bạn có quyền hợp pháp (cơ sở của tổ chức, không gian riêng, hoặc khu vực được uỷ quyền). Việc sử dụng K-Patrol để giám sát trái phép, vi phạm quyền riêng tư hoặc các hoạt động trái pháp luật bị nghiêm cấm và có thể dẫn đến việc chấm dứt dịch vụ.',
  },
  {
    heading: '5. Quyền sở hữu trí tuệ',
    body: 'Toàn bộ mã nguồn, thiết kế phần cứng, tài liệu kỹ thuật và thương hiệu K-Patrol thuộc sở hữu của nhóm phát triển. Bạn được cấp quyền sử dụng không độc quyền, không chuyển nhượng để vận hành robot phục vụ mục đích của mình, nhưng không được sao chép, phân phối hoặc tạo sản phẩm phái sinh nếu không có sự đồng ý bằng văn bản.',
  },
  {
    heading: '6. Giới hạn trách nhiệm',
    body: 'K-Patrol đang trong giai đoạn nghiên cứu và phát triển nguyên mẫu. Trong phạm vi pháp luật cho phép, chúng tôi không chịu trách nhiệm với các thiệt hại gián tiếp, mất dữ liệu hoặc gián đoạn vận hành phát sinh từ việc sử dụng dịch vụ. Người dùng nên triển khai biện pháp giám sát con người song song trong các môi trường rủi ro cao.',
  },
  {
    heading: '7. Thay đổi điều khoản',
    body: 'Chúng tôi có thể cập nhật các điều khoản này để phản ánh thay đổi về công nghệ hoặc quy định pháp luật. Phiên bản mới có hiệu lực ngay khi được đăng tải trên trang này. Việc tiếp tục sử dụng dịch vụ sau khi cập nhật được xem là chấp nhận các thay đổi.',
  },
  {
    heading: '8. Liên hệ',
    body: 'Mọi câu hỏi liên quan đến điều khoản sử dụng vui lòng gửi về địa chỉ hỗ trợ trong phần Cài đặt của ứng dụng hoặc qua trang chủ K-Patrol.',
  },
];

export default function TermsPage() {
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
            <FileText className="h-5 w-5 text-kpatrol-300" />
          </span>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-dark-text">
              Điều khoản sử dụng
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
            Cần làm rõ thêm? Xem{' '}
            <Link href="/privacy" className="text-kpatrol-400 hover:text-kpatrol-300">
              Chính sách bảo mật
            </Link>{' '}
            hoặc liên hệ qua mục Cài đặt &gt; Hỗ trợ.
          </p>
        </footer>
      </div>
    </div>
  );
}
