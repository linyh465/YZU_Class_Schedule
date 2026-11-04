import NewApp from './NewApp.jsx';

// The review route has independent course data and browser storage, so using it
// cannot change a visitor's production timetable.
export default function TestApp() {
  return (
    <NewApp
      dataDirectory="test-data"
      courseDetailsDirectory="test-data"
      storageNamespace="yzu-course-message-test"
      releaseLabel="選課訊息測試版"
      enableCourseMessageReview
    />
  );
}
